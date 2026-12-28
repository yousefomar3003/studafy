/**
 * Refresh-token issuance, rotation, and reuse detection — the session lifecycle (ST-071).
 *
 * A session is one row in `app.refresh_tokens` per token, chained by `family_id`. Every refresh
 * consumes the presented token and issues a new one into the same family, so a token is valid
 * exactly once. Re-presenting a token that was already consumed is the signal this whole design
 * exists for: it means two parties hold the same token, which only happens after a theft, so the
 * entire family is revoked and the legitimate holder is logged out along with the attacker. Losing a
 * session is the correct outcome — an attacker who keeps rotating silently forever is not.
 *
 * The one exception is a browser that never received its replacement: see `supersedeLostReply`.
 *
 * The functions here divide along a deliberate line. `issueTokenPair` and the revocation helpers
 * take a `TransactionSql` first, following the convention set by src/lib/events/emitter.ts and
 * middleware/auditEmitter.ts: the caller owns the transaction, so issuance can be composed into a
 * larger unit of work (a future login route mints a token and updates last_login_at atomically).
 * `rotateRefreshToken` takes the `Database` instead, because it must resolve a tenant before a
 * tenant transaction can exist — it owns its own transaction by necessity.
 *
 * See docs/architecture/SAD_13_session_model.md for the state machine and the threat model.
 */

import { randomUUID } from "node:crypto";

import { ERROR_CODES, LEGAL_DOCUMENT_VERSIONS } from "@studafy/constants";

import { openTenantTx, withTenantTx } from "../../../db/tenant-tx";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import { AuthException } from "../../../middleware/jwtAuth";
import { emitTokenReuseDetected } from "../auth-anomaly-events";
import { signAccessToken } from "../jwt/sign";
import { isSchoolClosed, schoolClosedException } from "../school-access";
import { hashSecret, mintOpaqueToken, parseOpaqueToken } from "../tokens/opaque-token";
import { isWebSessionRefused, mobileOnlyWebException } from "../web-access";

import { denylistRevoked, REVOCATION_REASONS } from "./revocation-service";

import type { Database } from "../../../db/client";
import type { SecurityEventSink } from "../../../lib/security/securityEventSink";
import type { Logger } from "../../../logger";
import type { AuthChannel } from "../channels";
import type { JtiDenylist } from "../denylist";
import type { KeyStore } from "../jwt/key-store";
import type { Role, SubscriptionStatus } from "@studafy/constants";
import type { TransactionSql } from "postgres";

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export interface SessionTokenConfig {
  keyStore: KeyStore;
  issuer: string;
  audience: string;
  /** Access-token lifetime. Threaded from env.JWT_ACCESS_TTL_SECONDS. */
  accessTtlSeconds: number;
  /** Refresh-token lifetime, applied fresh on every rotation. Threaded from env.JWT_REFRESH_TTL_SECONDS. */
  refreshTtlSeconds: number;
  /**
   * How long a session family may live from its first token, however often it rotates (QA-085).
   * Defaults to {@link REFRESH_ABSOLUTE_LIFETIME_SECONDS}.
   */
  refreshAbsoluteLifetimeSeconds?: number;
}

/**
 * 90 days: a session signs in again at least this often. Before QA-085 every rotation granted a
 * fresh refresh lifetime, so a stolen refresh token that kept rotating never had to end.
 */
export const REFRESH_ABSOLUTE_LIFETIME_SECONDS = 90 * 24 * 60 * 60;

/**
 * How long after a rotation a browser may present the consumed token again (see
 * `supersedeLostReply`). A reload follows the request it aborts within moments; ten seconds covers a
 * slow connection without giving a stolen token a useful life.
 */
export const LOST_REPLY_GRACE_SECONDS = 10;

/** Device metadata captured from the request. Explicit scalars, never a serialized blob. */
export interface DeviceContext {
  deviceId?: string | null;
  deviceName?: string | null;
  userAgent?: string | null;
  ipAddress?: string | null;
}

/** What a caller gets back from issuance or rotation. The refresh token exists here and nowhere else. */
export interface IssuedTokenPair {
  accessToken: string;
  /** Full `<school>.<user>.<secret>` string. Returned once; only its digest is stored. */
  refreshToken: string;
  sessionId: string;
  familyId: string;
  channel: AuthChannel;
  refreshExpiresAt: Date;
  accessExpiresInSeconds: number;
}

// ---------------------------------------------------------------------------
// Issuance
// ---------------------------------------------------------------------------

export interface IssueTokenPairParams {
  userId: string;
  schoolId: string;
  channel: AuthChannel;
  device?: DeviceContext;
  /** Continue an existing rotation chain. Omit to start a new session. */
  familyId?: string;
  /** The token this one replaces. Set only when rotating. */
  parentTokenId?: string;
}

/**
 * Mint an access/refresh pair and persist the refresh token's digest.
 *
 * Roles are read from `app.user_roles` rather than accepted from the caller. They are an authority
 * claim, and the one place they can be sourced from without becoming forgeable is the table that
 * defines them — a login route that passed in a role list would be one bug away from privilege
 * escalation.
 *
 * Refuses (403 SCHOOL_SUSPENDED) to mint anything for a closed school. Every sign-in path funnels
 * through here, so this is the backstop that keeps a closed school closed even on a path that does
 * not run the login policy itself (the web OAuth callbacks).
 */
export async function issueTokenPair(
  tx: TransactionSql,
  config: SessionTokenConfig,
  params: IssueTokenPairParams,
): Promise<IssuedTokenPair> {
  const [roles, claims] = await Promise.all([
    readUserRoles(tx, params.userId),
    readSessionClaims(tx, params.userId),
  ]);

  if (isSchoolClosed(claims.schoolStatus)) throw schoolClosedException();
  if (!isActiveUser(claims.userStatus)) throw inactiveUserException();
  if (isWebSessionRefused(params.channel, roles)) throw mobileOnlyWebException();

  const minted = mintOpaqueToken(params.schoolId, params.userId);
  const device = params.device ?? {};
  const expiresAt = new Date(Date.now() + config.refreshTtlSeconds * 1000);
  // Generated here rather than by a gen_random_uuid() default so the value is a plain bound
  // parameter in both statements below — mixing a SQL fragment into a parameter list is where
  // postgres.js template composition gets subtle, and this is not the place to be clever.
  const familyId = params.familyId ?? randomUUID();

  // The access token's identity is decided here rather than inside signAccessToken, because the
  // session row has to carry it: ST-072 revokes a family by projecting these two columns out of the
  // UPDATE and denylisting what it finds. A jti the signer kept to itself would be unrecoverable the
  // moment the response left the process, which is exactly the state ST-070's denylist sat in — a
  // revoke() with nothing able to call it.
  const accessJti = randomUUID();
  const accessExpiresAt = new Date(Date.now() + config.accessTtlSeconds * 1000);

  const [row] = await tx<{ id: string; family_id: string }[]>`
    INSERT INTO app.refresh_tokens (
      school_id, user_id, token_hash, family_id, parent_token_id,
      device_id, channel, device_name, user_agent, ip_address, expires_at,
      access_jti, access_expires_at
    ) VALUES (
      current_setting('app.school_id')::uuid,
      ${params.userId},
      ${minted.secretHash},
      ${familyId},
      ${params.parentTokenId ?? null},
      ${device.deviceId ?? null},
      ${params.channel},
      ${device.deviceName ?? null},
      ${device.userAgent ?? null},
      ${device.ipAddress ?? null},
      ${expiresAt},
      ${accessJti},
      ${accessExpiresAt}
    )
    RETURNING id, family_id
  `;

  const accessToken = await signAccessToken(
    config.keyStore,
    {
      sub: params.userId,
      school_id: params.schoolId,
      roles,
      entitlements_ver: claims.entitlementsVersion,
      channel: params.channel,
      subscription_status: claims.status,
      deletion_pending: claims.deletionPending,
      legal_acceptance_pending: claims.legalAcceptancePending,
    },
    {
      issuer: config.issuer,
      audience: config.audience,
      ttlSeconds: config.accessTtlSeconds,
      jti: accessJti,
    },
  );

  return {
    accessToken,
    refreshToken: minted.token,
    sessionId: row!.id,
    familyId: row!.family_id,
    channel: params.channel,
    refreshExpiresAt: expiresAt,
    accessExpiresInSeconds: config.accessTtlSeconds,
  };
}

/**
 * Every role the user holds in the current tenant.
 *
 * A user with no roles cannot be issued a token. That is a data-integrity failure rather than an
 * authorization outcome — `app.user_roles` is populated when a user is activated — and returning an
 * empty array would mint a token that authenticates but authorizes nothing, which is far harder to
 * diagnose downstream than a refusal here.
 */
async function readUserRoles(tx: TransactionSql, userId: string): Promise<Role[]> {
  const rows = await tx<{ role: Role }[]>`
    SELECT role FROM app.user_roles WHERE user_id = ${userId} ORDER BY role
  `;

  if (rows.length === 0) {
    throw new AuthException(ERROR_CODES.AUTH_SESSION_NOT_FOUND, "User has no roles in this tenant");
  }

  return rows.map((row) => row.role);
}

/** The two tenant-scoped claims an access token carries beyond the caller's own identity. */
interface SessionClaims {
  status: SubscriptionStatus;
  entitlementsVersion: number;
  /** The school's lifecycle status. Not a claim; read alongside so issuance can refuse a closed school. */
  schoolStatus: string | null;
  /** Whether the user has a self-service deletion scheduled (000143): the `deletion_pending` claim. */
  deletionPending: boolean;
  /**
   * Whether the user has yet to accept the current Terms of Service and Privacy Policy
   * (LEGAL_DOCUMENT_VERSIONS; 000188): the `legal_acceptance_pending` claim.
   */
  legalAcceptancePending: boolean;
  /** The user's own status (app.user_status). Not a claim; read so issuance and rotation can refuse
   * a suspended or archived account (QA-010). */
  userStatus: string | null;
}

/**
 * Read the tenant's subscription lifecycle status and entitlement version, in one round trip.
 *
 * Both default for a tenant whose provisioning has not yet written a row: "trialing" is the
 * long-standing defensive fallback (school creation and provisioning completion are not atomic, and
 * there is a window where `app.subscriptions` has nothing), and 1 is the entitlement genesis — an
 * absent `app.entitlement_versions` row *is* version 1, with the first bump writing 2.
 *
 * That genesis value is why this change needs no backfill and forces no re-login: every token minted
 * before ST-133 carries a hardcoded `entitlements_ver: 1`, which is exactly what a school with no
 * counter row resolves to, and jwtAuthMiddleware compares with `<` rather than `!==`. Those tokens
 * stay valid until the school's first real subscription change, which is precisely when they should
 * stop being.
 *
 * Scalar subqueries rather than a join: `app.subscriptions`, `app.entitlement_versions` and
 * `app.schools` are independent single-row lookups, and a join between them would return no row at
 * all when either side is missing — losing the fallback this function exists to provide.
 */
async function readSessionClaims(tx: TransactionSql, userId: string): Promise<SessionClaims> {
  const [row] = await tx<
    {
      status: SubscriptionStatus;
      version: string;
      school_status: string | null;
      deletion_pending: boolean | null;
      legal_acceptance_pending: boolean | null;
      user_status: string | null;
    }[]
  >`
    SELECT
      COALESCE(
        (SELECT status::text FROM app.subscriptions
          WHERE school_id = current_setting('app.school_id')::uuid),
        'trialing'
      ) AS status,
      COALESCE(
        (SELECT version FROM app.entitlement_versions
          WHERE school_id = current_setting('app.school_id')::uuid
            AND subject_type = 'school'
            AND subject_id = current_setting('app.school_id')::uuid),
        1
      )::text AS version,
      (SELECT status::text FROM app.schools
        WHERE id = current_setting('app.school_id')::uuid) AS school_status,
      (SELECT deletion_due_at IS NOT NULL FROM app.users
        WHERE id = ${userId}::uuid) AS deletion_pending,
      (SELECT terms_version IS DISTINCT FROM ${LEGAL_DOCUMENT_VERSIONS.terms}
              OR privacy_version IS DISTINCT FROM ${LEGAL_DOCUMENT_VERSIONS.privacy}
         FROM app.users WHERE id = ${userId}::uuid) AS legal_acceptance_pending,
      (SELECT status::text FROM app.users WHERE id = ${userId}::uuid) AS user_status
  `;

  return {
    status: row?.status ?? "trialing",
    entitlementsVersion: Number(row?.version ?? 1),
    schoolStatus: row?.school_status ?? null,
    deletionPending: row?.deletion_pending ?? false,
    legalAcceptancePending: row?.legal_acceptance_pending ?? false,
    userStatus: row?.user_status ?? null,
  };
}

/**
 * Only an active (or not yet activated) account may hold a session (QA-010). Suspended and archived
 * accounts are refused on every path -- member-password login already refused them, but the OAuth,
 * review and invitation paths, and refresh rotation, never read users.status at all.
 */
function isActiveUser(status: string | null): boolean {
  return status === "active" || status === "invited";
}

function inactiveUserException(): AuthException {
  // The generic credentials code, as member-password login uses for the same case: the response
  // does not tell a stranger which accounts exist and are switched off.
  return new AuthException(ERROR_CODES.AUTH_INVALID_CREDENTIALS, "This account is not active");
}

// ---------------------------------------------------------------------------
// Rotation
// ---------------------------------------------------------------------------

export interface RotateParams {
  presentedToken: string;
  requestId?: string;
  device?: DeviceContext;
  log?: Logger;
  /** Where auth anomaly events are persisted. Omitted in tests. */
  eventSink?: SecurityEventSink | null;
  /**
   * Where a reused family's outstanding access tokens are denied (F-08). Null when Redis is
   * unconfigured; the family is then revoked in Postgres only, and its access tokens age out.
   */
  denylist?: JtiDenylist | null;
  /**
   * The token arrived in the browser's refresh cookie, so an aborted page may have lost the reply
   * that replaced it. Only then is `supersedeLostReply` considered.
   */
  fromCookie?: boolean;
}

/**
 * Consume a refresh token and issue its replacement.
 *
 * The sequence is fixed by the RLS ordering problem described in
 * db/migrations/000029_add_refresh_token_session_columns.sql: the tenant must be known before any
 * tenant-scoped query can run, so the tenant and user are read out of the token itself and
 * everything happens inside one fully fenced transaction.
 *
 * Every rejection below is the same 401 with a code the client can act on, and deliberately reveals
 * nothing about which check failed beyond expired-versus-not. A caller probing tokens learns only
 * "no" — not whether the ids named a real tenant, whether the secret was close, or whether the session
 * belongs to a real user.
 */
export async function rotateRefreshToken(
  database: Database,
  config: SessionTokenConfig,
  params: RotateParams,
): Promise<IssuedTokenPair> {
  const parsed = parseOpaqueToken(params.presentedToken);
  if (!parsed) {
    throw new AuthException(ERROR_CODES.AUTH_TOKEN_INVALID, "Invalid refresh token");
  }

  // --- 1. Tenant context comes from the token itself -------------------------
  //
  // Unverified at this point, and that is fine: they are used only to scope the lookup, and the
  // lookup still has to find a row whose token_hash matches the presented secret *within* that
  // scope. Wrong ids find nothing. See opaque-token.ts for why they are in the token at all.
  const tenant = {
    schoolId: parsed.schoolId,
    userId: parsed.userId,
    requestId: params.requestId,
  };

  // The row lock is the concurrency boundary. A second request for the same token waits here, then
  // reads the version consumed by the winner and enters the reuse branch in this same transaction.
  const transaction = await openTenantTx(database, tenant, (tx) =>
    loadSessionForRotation(tx, hashSecret(parsed.secret)),
  );
  let outcome: RotationOutcome;
  let committed = false;

  try {
    const tx = transaction.tx;
    const session = transaction.initial;
    outcome = await (async (): Promise<RotationOutcome> => {
      // Finding a row is the secret verification: the digest matched inside both tenant and user RLS
      // fences. Wrong locators and wrong secrets are indistinguishable from an absent session.
      if (!session) return { kind: "not_found" };

      // A closed school is checked before reuse. Closing a school revokes every session in it, so
      // each of its users' next refresh presents a revoked token; reporting that as reuse would file
      // a theft alarm per user and hide the real answer — which is that the school is gone.
      const claims = await readSessionClaims(tx, session.user_id);
      if (isSchoolClosed(claims.schoolStatus)) return { kind: "school_closed" };

      // A suspended or archived user's family ends here, before the reuse check: the deactivation
      // revoked its rows, and reporting their next refresh as theft would be a false alarm. Revoking
      // again covers the window where the status committed but the revocation did not.
      if (!isActiveUser(claims.userStatus)) {
        await tx`
          UPDATE app.refresh_tokens
             SET revoked_at = CURRENT_TIMESTAMP
           WHERE family_id = ${session.family_id}
             AND revoked_at IS NULL
        `;
        return { kind: "user_inactive" };
      }

      // Reuse is checked before expiry. The revocation and audit record must commit, so the public
      // exception is raised only after this transaction returns successfully.
      let replacing: string | null = null;
      if (session.rotated_at !== null || session.revoked_at !== null) {
        replacing = params.fromCookie ? await supersedeLostReply(tx, session, params.device) : null;
        if (replacing === null) {
          return { kind: "reuse", event: await revokeReusedSession(tx, session) };
        }
        params.log?.info(
          { family_id: session.family_id, session_id: session.id },
          "refresh reply was lost — unused replacement superseded",
        );
      }

      if (session.expires_at.getTime() <= Date.now()) return { kind: "expired" };

      // The family's absolute end (QA-085), from its first token's issue time.
      const [family] = await tx<{ started: Date }[]>`
        SELECT min(issued_at) AS started FROM app.refresh_tokens
        WHERE family_id = ${session.family_id}
      `;
      const familyEndsAt =
        family!.started.getTime() +
        (config.refreshAbsoluteLifetimeSeconds ?? REFRESH_ABSOLUTE_LIFETIME_SECONDS) * 1000;
      if (familyEndsAt <= Date.now()) return { kind: "expired" };

      if (session.roles.length === 0) {
        throw new AuthException(
          ERROR_CODES.AUTH_SESSION_NOT_FOUND,
          "User has no roles in this tenant",
        );
      }

      // A web session that predates the mobile-only rule, or whose web role was since removed,
      // stops here rather than living on through rotation.
      if (isWebSessionRefused(session.channel, session.roles)) return { kind: "mobile_only" };

      const minted = mintOpaqueToken(session.school_id, session.user_id);
      const childId = randomUUID();
      const expiresAt = new Date(
        Math.min(Date.now() + config.refreshTtlSeconds * 1000, familyEndsAt),
      );
      // Generated up front, like childId above and for the same reason: signing and persistence run
      // concurrently below, so every value both statements need has to exist before either starts.
      // Taking the jti back from the signer would serialize them.
      const accessJti = randomUUID();
      const accessExpiresAt = new Date(Date.now() + config.accessTtlSeconds * 1000);

      // `claims` was read above, before the reuse check, and is reused here: every value both
      // statements below need has to exist before either starts.

      // Signing and persistence are independent once the locked row has supplied the claims. Run
      // them together, but do not commit until both succeed: a signing failure therefore rolls the
      // inserted child and parent transition back as one unit.
      const accessTokenPromise = signAccessToken(
        config.keyStore,
        {
          sub: session.user_id,
          school_id: session.school_id,
          roles: session.roles,
          entitlements_ver: claims.entitlementsVersion,
          channel: session.channel,
          subscription_status: claims.status,
          deletion_pending: claims.deletionPending,
          legal_acceptance_pending: claims.legalAcceptancePending,
        },
        {
          issuer: config.issuer,
          audience: config.audience,
          ttlSeconds: config.accessTtlSeconds,
          jti: accessJti,
        },
      );

      const persistencePromise = tx<{ session_id: string; family_id: string }[]>`
      WITH child AS (
        INSERT INTO app.refresh_tokens (
          id, school_id, user_id, token_hash, family_id, parent_token_id,
          device_id, channel, device_name, user_agent, ip_address, expires_at,
          access_jti, access_expires_at
        ) VALUES (
          ${childId},
          current_setting('app.school_id')::uuid,
          ${session.user_id},
          ${minted.secretHash},
          ${session.family_id},
          ${session.id},
          ${session.device_id},
          ${session.channel},
          ${session.device_name},
          ${params.device?.userAgent ?? session.user_agent},
          ${params.device?.ipAddress ?? session.ip_address},
          ${expiresAt},
          ${accessJti},
          ${accessExpiresAt}
        )
        RETURNING id, family_id
      )
      UPDATE app.refresh_tokens AS parent
         SET rotated_at = COALESCE(parent.rotated_at, CURRENT_TIMESTAMP),
             replaced_by_token_id = child.id
        FROM child
       WHERE parent.id = ${session.id}
         AND parent.replaced_by_token_id IS NOT DISTINCT FROM ${replacing}::uuid
         AND (parent.rotated_at IS NULL) = (${replacing}::uuid IS NULL)
         AND parent.revoked_at IS NULL
      RETURNING child.id AS session_id, child.family_id
      `.execute();

      const [signingResult, persistenceResult] = await Promise.allSettled([
        accessTokenPromise,
        persistencePromise,
      ]);
      // Drain both operations before throwing so rollback is never queued behind an in-flight
      // statement on the reserved connection.
      if (signingResult.status === "rejected") throw signingResult.reason;
      if (persistenceResult.status === "rejected") throw persistenceResult.reason;

      const accessToken = signingResult.value;
      const persisted = persistenceResult.value;
      const row = persisted[0];
      if (!row) throw new Error("locked refresh token was not consumed");
      await transaction.commit();
      committed = true;

      return {
        kind: "issued",
        pair: {
          accessToken,
          refreshToken: minted.token,
          sessionId: row.session_id,
          familyId: row.family_id,
          channel: session.channel,
          refreshExpiresAt: expiresAt,
          accessExpiresInSeconds: config.accessTtlSeconds,
        },
      };
    })();
    if (!committed) await transaction.commit();
  } catch (error) {
    await transaction.rollback();
    throw error;
  }

  if (outcome.kind === "issued") return outcome.pair;
  if (outcome.kind === "not_found") {
    throw new AuthException(ERROR_CODES.AUTH_SESSION_NOT_FOUND, "Invalid refresh token");
  }
  if (outcome.kind === "expired") {
    throw new AuthException(ERROR_CODES.AUTH_TOKEN_EXPIRED, "Refresh token has expired");
  }
  if (outcome.kind === "school_closed") throw schoolClosedException();
  if (outcome.kind === "user_inactive") {
    throw new AuthException(ERROR_CODES.AUTH_SESSION_NOT_FOUND, "Invalid refresh token");
  }
  if (outcome.kind === "mobile_only") throw mobileOnlyWebException();

  emitTokenReuseDetected(params.log, params.eventSink, {
    familyId: outcome.event.familyId,
    sessionId: outcome.event.sessionId,
    deviceId: outcome.event.deviceId,
    revokedTokenCount: outcome.event.revokedTokenCount,
    clientIp: params.device?.ipAddress,
    userAgent: params.device?.userAgent,
  });

  // F-08: the Postgres revocation above stops the family from refreshing, but the access token it
  // last minted — possibly the attacker's — is stateless and would otherwise live out its TTL.
  // Commit-then-denylist, as in revocation-service.ts. A Redis failure surfaces as a 503, and the
  // client's retry re-enters this branch and denylists again (see revokeReusedSession).
  await denylistRevoked(params.denylist ?? null, outcome.event.accessTokens, {
    reason: REVOCATION_REASONS.REFRESH_TOKEN_REUSE,
    subject: { familyId: outcome.event.familyId },
    log: params.log,
  });
  throw new AuthException(ERROR_CODES.AUTH_TOKEN_INVALID, "Invalid refresh token");
}

/**
 * Retire the replacement a browser never received, so its consumed token can be rotated once more.
 *
 * Every page load refreshes. A reload or navigation that aborts that request leaves the browser with
 * the token the server has already consumed; treating the next page's refresh as theft signed real
 * users out. The consumed token is therefore honoured again, but only when all of these hold:
 *   - a web session, within LOST_REPLY_GRACE_SECONDS of the *first* time the token was consumed;
 *   - the same user agent as the request that consumed it;
 *   - its replacement was never presented: that is what separates a lost reply from two holders.
 *
 * The replacement is revoked in the same transaction, so a family still has exactly one live token,
 * and whoever does hold the replacement burns the family by presenting it.
 *
 * Returns the retired replacement's id, or null when this is reuse.
 */
async function supersedeLostReply(
  tx: TransactionSql,
  session: SessionRow,
  device: DeviceContext | undefined,
): Promise<string | null> {
  if (session.channel !== "web" || session.revoked_at !== null) return null;

  const [retired] = await tx<{ id: string }[]>`
    UPDATE app.refresh_tokens AS replacement
       -- This transaction may have opened before the one it waited for issued the replacement.
       SET revoked_at = GREATEST(CURRENT_TIMESTAMP, replacement.issued_at)
      FROM app.refresh_tokens AS consumed
     WHERE consumed.id = ${session.id}
       AND consumed.rotated_at > CURRENT_TIMESTAMP - make_interval(secs => ${LOST_REPLY_GRACE_SECONDS}::double precision)
       AND replacement.id = consumed.replaced_by_token_id
       AND replacement.rotated_at IS NULL
       AND replacement.revoked_at IS NULL
       AND replacement.user_agent IS NOT DISTINCT FROM ${device?.userAgent ?? session.user_agent}
    RETURNING replacement.id
  `;
  return retired?.id ?? null;
}

/**
 * Burn down a compromised token family.
 *
 * Three things happen together, in one transaction, and the audit row is part of that atomicity
 * rather than a best-effort afterthought: emitAuditLog throws on failure, which rolls the revocation
 * back. A revocation nobody can prove happened is worse than one that visibly failed.
 *
 * The device is revoked alongside the family because ST-071 requires active sessions for the device
 * to be cleared, and app.user_devices is what "the device" means in this schema — leaving its push
 * token live would keep delivering notifications to a handset an attacker holds.
 */
async function revokeReusedSession(tx: TransactionSql, session: SessionRow): Promise<ReuseEvent> {
  const revoked = await tx`
    UPDATE app.refresh_tokens
       SET revoked_at = CURRENT_TIMESTAMP
     WHERE family_id = ${session.family_id}
       AND revoked_at IS NULL
    RETURNING id
  `;

  // Every access token the family minted that has not yet expired, not just those on rows the
  // UPDATE above just revoked. A family already revoked by an earlier reuse (or by a reuse whose
  // denylist write failed) yields no rows above, and this is what lets a retry still deny them.
  const accessTokens = await tx<SessionAccessRow[]>`
    SELECT access_jti, access_expires_at
      FROM app.refresh_tokens
     WHERE family_id = ${session.family_id}
       AND access_jti IS NOT NULL
       AND access_expires_at > CURRENT_TIMESTAMP
  `;

  if (session.device_id !== null) {
    await tx`
      UPDATE app.user_devices
         SET revoked_at = CURRENT_TIMESTAMP
       WHERE id = ${session.device_id}
         AND revoked_at IS NULL
    `;
  }

  await emitAuditLog(tx, {
    action: "logout",
    targetTable: "refresh_tokens",
    // The family, not the individual token: the family is what was revoked, and it is the id that
    // makes every row in the chain findable from this one audit entry.
    targetId: session.family_id,
    newValues: {
      reason: "refresh_token_reuse_detected",
      family_id: session.family_id,
      session_id: session.id,
      device_id: session.device_id,
      revoked_token_count: revoked.length,
    },
    userAgent: session.user_agent,
    clientIp: session.ip_address,
  });

  return {
    familyId: session.family_id,
    sessionId: session.id,
    deviceId: session.device_id,
    revokedTokenCount: revoked.length,
    accessTokens,
  };
}

// ---------------------------------------------------------------------------
// Session enumeration and termination
// ---------------------------------------------------------------------------

export interface ActiveSession {
  id: string;
  deviceId: string | null;
  deviceName: string | null;
  channel: AuthChannel;
  userAgent: string | null;
  ipAddress: string | null;
  issuedAt: Date;
  expiresAt: Date;
  /** The parent who opened this session from the parent app (000217), or null for an ordinary sign-in. */
  openedByGuardianUserId: string | null;
}

/**
 * The caller's live sessions — one row per family, not per token.
 *
 * A 30-day-old session has rotated hundreds of times and left every consumed token behind as a row.
 * Listing tokens would show a user hundreds of entries for one browser. DISTINCT ON collapses each
 * family to its live tip, which is what a human means by "a session".
 */
export async function listActiveSessions(
  tx: TransactionSql,
  userId: string,
): Promise<ActiveSession[]> {
  const rows = await tx<
    {
      id: string;
      device_id: string | null;
      device_name: string | null;
      channel: AuthChannel;
      user_agent: string | null;
      ip_address: string | null;
      issued_at: Date;
      expires_at: Date;
      opened_by_guardian_user_id: string | null;
    }[]
  >`
    SELECT DISTINCT ON (rt.family_id)
      rt.id, rt.device_id, rt.device_name, rt.channel, rt.user_agent, rt.ip_address,
      rt.issued_at, rt.expires_at, g.guardian_user_id AS opened_by_guardian_user_id
    FROM app.refresh_tokens AS rt
    LEFT JOIN app.guardian_issued_sessions AS g
      ON g.school_id = rt.school_id AND g.family_id = rt.family_id
    WHERE rt.user_id = ${userId}
      AND rt.revoked_at IS NULL
      AND rt.rotated_at IS NULL
      AND rt.expires_at > CURRENT_TIMESTAMP
    ORDER BY rt.family_id, rt.issued_at DESC
  `;

  // token_hash is absent from the projection by design, not by oversight: this response
  // is handed to a client, and either one would turn a session list into a set of credentials.
  return rows.map((row) => ({
    id: row.id,
    deviceId: row.device_id,
    deviceName: row.device_name,
    channel: row.channel,
    userAgent: row.user_agent,
    ipAddress: row.ip_address,
    issuedAt: row.issued_at,
    expiresAt: row.expires_at,
    openedByGuardianUserId: row.opened_by_guardian_user_id ?? null,
  }));
}

/** A registered device and how many live sessions are currently bound to it. */
export interface UserDevice {
  id: string;
  platform: string;
  lastSeen: Date;
  createdAt: Date;
  activeSessionCount: number;
}

/**
 * The caller's registered, unrevoked devices.
 *
 * Distinct from listActiveSessions, which enumerates token families. A device is the physical thing
 * a person recognises and wants to revoke — "my old phone" — whereas a family is a login on it, and
 * one device can carry several. The session count is what makes the list actionable rather than
 * merely informational.
 *
 * fcm_token is absent from the projection for the same reason token_hash is absent from the session
 * list: it is a credential for the push channel, and this response is handed to a client.
 */
export async function listUserDevices(tx: TransactionSql, userId: string): Promise<UserDevice[]> {
  const rows = await tx<
    {
      id: string;
      platform: string;
      last_seen: Date;
      created_at: Date;
      active_session_count: string;
    }[]
  >`
    SELECT d.id, d.platform::text AS platform, d.last_seen, d.created_at,
           count(rt.family_id) AS active_session_count
      FROM app.user_devices AS d
      LEFT JOIN app.refresh_tokens AS rt
             ON rt.device_id = d.id
            AND rt.revoked_at IS NULL
            AND rt.rotated_at IS NULL
            AND rt.expires_at > CURRENT_TIMESTAMP
     WHERE d.user_id = ${userId}
       AND d.revoked_at IS NULL
     GROUP BY d.id, d.platform, d.last_seen, d.created_at
     ORDER BY d.last_seen DESC
  `;

  return rows.map((row) => ({
    id: row.id,
    platform: row.platform,
    lastSeen: row.last_seen,
    createdAt: row.created_at,
    // count() comes back as a bigint, which postgres.js surfaces as a string to avoid a silent
    // precision loss past 2^53. Harmless for a session count, but the cast has to be explicit or the
    // JSON response would carry a quoted number.
    activeSessionCount: Number(row.active_session_count),
  }));
}

/**
 * Another user's live sessions, for an administrator (ST-187).
 *
 * `refresh_tokens_owner` (000029) restricts a plain `studafy_app` query to the caller's own rows, so
 * this cannot be `listActiveSessions` with a different id — it has to go through
 * `app.admin_list_user_sessions`, the SECURITY DEFINER seam 000100 adds specifically for this read,
 * mirroring how `adminRevokeUserSessions` already goes through a SECURITY DEFINER seam to write.
 * Cross-tenant targets and nonexistent ids both come back as an empty list rather than an error —
 * the same non-enumerable convention the revoke routes use.
 */
export async function adminListUserSessions(
  tx: TransactionSql,
  targetUserId: string,
): Promise<ActiveSession[]> {
  const rows = await tx<
    {
      id: string;
      device_id: string | null;
      device_name: string | null;
      channel: AuthChannel;
      user_agent: string | null;
      ip_address: string | null;
      issued_at: Date;
      expires_at: Date;
      opened_by_guardian_user_id: string | null;
    }[]
  >`SELECT * FROM app.admin_list_user_sessions(${targetUserId})`;

  return rows.map((row) => ({
    id: row.id,
    deviceId: row.device_id,
    deviceName: row.device_name,
    channel: row.channel,
    userAgent: row.user_agent,
    ipAddress: row.ip_address,
    issuedAt: row.issued_at,
    expiresAt: row.expires_at,
    openedByGuardianUserId: row.opened_by_guardian_user_id ?? null,
  }));
}

/** Another user's registered, unrevoked devices, for an administrator. See adminListUserSessions. */
export async function adminListUserDevices(
  tx: TransactionSql,
  targetUserId: string,
): Promise<UserDevice[]> {
  const rows = await tx<
    {
      id: string;
      platform: string;
      last_seen: Date;
      created_at: Date;
      active_session_count: string;
    }[]
  >`SELECT * FROM app.admin_list_user_devices(${targetUserId})`;

  return rows.map((row) => ({
    id: row.id,
    platform: row.platform,
    lastSeen: row.last_seen,
    createdAt: row.created_at,
    activeSessionCount: Number(row.active_session_count),
  }));
}

/** Wire-shape projection of a session, shared by the self-service and admin session-list routes. */
export function sessionToResponse(session: ActiveSession): {
  id: string;
  device_id: string | null;
  device_name: string | null;
  channel: AuthChannel;
  user_agent: string | null;
  ip_address: string | null;
  issued_at: string;
  expires_at: string;
  opened_by_guardian_user_id: string | null;
} {
  return {
    id: session.id,
    device_id: session.deviceId,
    device_name: session.deviceName,
    channel: session.channel,
    user_agent: session.userAgent,
    ip_address: session.ipAddress,
    issued_at: session.issuedAt.toISOString(),
    expires_at: session.expiresAt.toISOString(),
    opened_by_guardian_user_id: session.openedByGuardianUserId,
  };
}

/** Wire-shape projection of a device, shared by the self-service and admin device-list routes. */
export function deviceToResponse(device: UserDevice): {
  id: string;
  platform: string;
  last_seen: string;
  created_at: string;
  active_session_count: number;
} {
  return {
    id: device.id,
    platform: device.platform,
    last_seen: device.lastSeen.toISOString(),
    created_at: device.createdAt.toISOString(),
    active_session_count: device.activeSessionCount,
  };
}

/**
 * Register or refresh an FCM push-token device.
 *
 * Two-step: first calls `app.claim_device_token()` to soft-revoke any *other* user in the same
 * school who is still routing pushes to this token (the SECURITY DEFINER seam that crosses the
 * restrictive user policy), then upserts the caller's own row. The unique constraint on
 * (user_id, fcm_token) means re-registration is a conflict-free UPDATE; a genuinely new token
 * inserts. `revoked_at = NULL` on the UPDATE path reactivates a previously soft-revoked row if the
 * same user re-registers the same token after a gap.
 */
export async function registerDeviceToken(
  tx: TransactionSql,
  userId: string,
  schoolId: string,
  fcmToken: string,
  platform: "ios" | "android" | "web",
  options: { keepOtherAccounts?: boolean } = {},
): Promise<{ id: string }> {
  // Skipped when the phone holds several signed-in accounts (the app's account switcher): each of
  // them registers the same token under its own session and removes its own row when it signs
  // out, so taking the token from the others would leave only the active account notified.
  if (options.keepOtherAccounts !== true) {
    await tx`SELECT app.claim_device_token(${fcmToken})`;
  }

  const [row] = await tx<{ id: string }[]>`
    INSERT INTO app.user_devices (school_id, user_id, fcm_token, platform)
    VALUES (${schoolId}::uuid, ${userId}::uuid, ${fcmToken}, ${platform}::app.device_platform)
    ON CONFLICT (user_id, fcm_token)
    DO UPDATE SET
      -- GREATEST: CURRENT_TIMESTAMP is this transaction's start, which can predate the row when an
      -- overlapping registration of the same token inserted it first (the app registers around
      -- sign-in and the permission prompt); the timestamp checks require >= created_at.
      last_seen  = GREATEST(CURRENT_TIMESTAMP, app.user_devices.created_at),
      platform   = EXCLUDED.platform,
      updated_at = GREATEST(CURRENT_TIMESTAMP, app.user_devices.created_at),
      revoked_at = NULL
    RETURNING id
  `;

  return { id: row!.id };
}

/**
 * Soft-revoke the caller's own registration of one push token, on sign-out. Returns how many rows
 * it revoked (0 or 1). Another user's registration of the same token is never touched: on a phone
 * with several signed-in accounts, the others keep receiving their notifications.
 */
export async function deregisterDeviceToken(
  tx: TransactionSql,
  userId: string,
  fcmToken: string,
): Promise<number> {
  const rows = await tx`
    UPDATE app.user_devices
       SET revoked_at = CURRENT_TIMESTAMP,
           updated_at = GREATEST(CURRENT_TIMESTAMP, created_at)
     WHERE user_id = ${userId}::uuid
       AND fcm_token = ${fcmToken}
       AND revoked_at IS NULL
  `;
  return rows.count;
}

/**
 * Soft-revoke a device registration.
 *
 * Sets revoked_at rather than deleting, matching how app.user_devices is treated everywhere else in
 * this schema (000017 makes soft revocation the rule and app.claim_device_token the precedent): the
 * row is evidence for a later investigation, and a delete would also break the composite foreign key
 * every refresh_tokens row bound to this device holds.
 *
 * Scoped to the caller's own user_id in addition to the RLS fence, so a device id belonging to
 * another user in the same tenant matches nothing rather than being deregistered.
 */
export async function deregisterDevice(
  tx: TransactionSql,
  userId: string,
  deviceId: string,
): Promise<number> {
  const revoked = await tx`
    UPDATE app.user_devices
       SET revoked_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
     WHERE id = ${deviceId}
       AND user_id = ${userId}
       AND revoked_at IS NULL
    RETURNING id
  `;
  return revoked.length;
}

/** Where a presented refresh token points: its tenant, its family, and the metadata to audit with. */
export interface ResolvedFamily {
  schoolId: string;
  userId: string;
  familyId: string;
  userAgent: string | null;
  ipAddress: string | null;
}

/**
 * Resolve a presented refresh token to the family it belongs to, without revoking anything.
 *
 * Logout needs the tenant, the user, and the family before it can open a revoking transaction, and
 * it has none of them: it is an unauthenticated route, so there is no access token and no auth
 * context. The token itself is the only source, which is why the wire format carries the two ids —
 * see 000029's header.
 *
 * Returns undefined for an unparseable or unknown token rather than throwing. Logout is
 * unauthenticated and answers 200 either way; reporting "that token does not exist" to a caller
 * asking to destroy it would be a probing oracle, and there is nothing a client could do
 * differently.
 *
 * Matching on the digest is what makes this safe to expose unauthenticated: the ids in the token
 * only scope the search, and a caller who knows someone's school and user ids but not their secret
 * finds nothing. Otherwise a pair of identifiers the access token already publishes as claims would
 * become a denial-of-service primitive.
 */
export async function resolveFamilyByToken(
  database: Database,
  presentedToken: string,
  requestId?: string,
): Promise<ResolvedFamily | undefined> {
  const parsed = parseOpaqueToken(presentedToken);
  if (!parsed) return undefined;

  const tenant = { schoolId: parsed.schoolId, userId: parsed.userId, requestId };

  const session = await withTenantTx(database, tenant, (tx) =>
    loadSessionByHash(tx, hashSecret(parsed.secret)),
  );
  if (!session) return undefined;

  return {
    schoolId: session.school_id,
    userId: session.user_id,
    familyId: session.family_id,
    userAgent: session.user_agent,
    ipAddress: session.ip_address,
  };
}

// ---------------------------------------------------------------------------
// Shared internals
// ---------------------------------------------------------------------------

interface SessionRow {
  id: string;
  school_id: string;
  user_id: string;
  token_hash: Buffer;
  family_id: string;
  device_id: string | null;
  channel: AuthChannel;
  device_name: string | null;
  user_agent: string | null;
  ip_address: string | null;
  expires_at: Date;
  rotated_at: Date | null;
  revoked_at: Date | null;
}

interface RotationSessionRow extends SessionRow {
  roles: Role[];
}

interface SessionAccessRow {
  access_jti: string | null;
  access_expires_at: Date | null;
}

interface ReuseEvent {
  familyId: string;
  sessionId: string;
  deviceId: string | null;
  revokedTokenCount: number;
  /** The family's unexpired access tokens, denylisted after the transaction commits. */
  accessTokens: SessionAccessRow[];
}

type RotationOutcome =
  | { kind: "issued"; pair: IssuedTokenPair }
  | { kind: "not_found" }
  | { kind: "expired" }
  | { kind: "school_closed" }
  | { kind: "user_inactive" }
  | { kind: "mobile_only" }
  | { kind: "reuse"; event: ReuseEvent };

/** Lock the presented row and fetch its authoritative roles in the same indexed round trip. */
function loadSessionForRotation(
  tx: TransactionSql,
  tokenHash: Buffer,
): Promise<RotationSessionRow | undefined> {
  return tx<RotationSessionRow[]>`
    SELECT rt.id, rt.school_id, rt.user_id, rt.token_hash, rt.family_id, rt.device_id,
           rt.channel, rt.device_name, rt.user_agent, rt.ip_address, rt.expires_at,
           rt.rotated_at, rt.revoked_at,
           ARRAY(
             SELECT ur.role::text
               FROM app.user_roles AS ur
              WHERE ur.user_id = rt.user_id
              ORDER BY ur.role
           )::text[] AS roles
      FROM app.refresh_tokens AS rt
     WHERE rt.token_hash = ${tokenHash}
       FOR UPDATE OF rt
  `.then((rows) => rows[0]);
}

/**
 * Find a session by the digest of its secret.
 *
 * Runs inside a tenant transaction, so tenant_isolation and refresh_tokens_owner both apply on top
 * of the `token_hash` match. uq_refresh_tokens_token_hash makes it a unique index point-lookup.
 */
function loadSessionByHash(tx: TransactionSql, tokenHash: Buffer): Promise<SessionRow | undefined> {
  return tx<SessionRow[]>`
    SELECT id, school_id, user_id, token_hash, family_id, device_id, channel,
           device_name, user_agent, ip_address, expires_at, rotated_at, revoked_at
      FROM app.refresh_tokens
     WHERE token_hash = ${tokenHash}
  `.then((rows) => rows[0]);
}
