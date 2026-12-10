import { ERROR_CODES } from "@studafy/constants";
import { captureError, resolveRoute } from "@studafy/observability";
import { problemDetailsSchema } from "@studafy/shared-schemas";
import { HTTPException } from "hono/http-exception";
import { z, ZodError } from "zod";

import { CodedHttpException } from "../coded-http-exception";
import { sanitizeSensitivePath } from "../lib/security/sensitive-path";

import { AuthException } from "./jwtAuth";
import { getLocalizedMessage } from "./locale";

import type { Logger } from "../logger";
import type { SupportedLocale } from "./locale";
import type { AppEnv } from "./requestId";
import type { ErrorCode } from "@studafy/constants";
import type { CaptureContext } from "@studafy/observability";
import type { ErrorHandler, NotFoundHandler } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/**
 * RFC 9457 Problem Details error handler with locale support.
 *
 * Maps typed error codes from @studafy/constants to HTTP status codes and returns
 * localized error messages based on the Accept-Language header.
 *
 * The error envelope contains:
 * - type: "about:blank" (RFC 9457 §3.1)
 * - title: Human-readable status description
 * - status: HTTP status code
 * - detail: Localized error message (optional, only for 4xx)
 * - code: Machine-readable error code from @studafy/constants
 * - request_id: UUID linking to log lines and audit trail
 *
 * Security: 5xx errors never leak internal details to the client. Only the error code
 * and request_id are returned. Full error details are logged server-side.
 */

const PROBLEM_CONTENT_TYPE = "application/problem+json";
const BLANK_TYPE = "about:blank";

export const apiProblemSchema = problemDetailsSchema.extend({ request_id: z.uuid() });
export type ApiProblem = z.infer<typeof apiProblemSchema>;

const STATUS_TITLES = new Map<number, string>([
  [400, "Bad Request"],
  [401, "Unauthorized"],
  [402, "Payment Required"],
  [403, "Forbidden"],
  [404, "Not Found"],
  [409, "Conflict"],
  [410, "Gone"],
  [422, "Unprocessable Content"],
  [429, "Too Many Requests"],
  [500, "Internal Server Error"],
  [501, "Not Implemented"],
  [502, "Bad Gateway"],
  [503, "Service Unavailable"],
]);

const STATUS_ERROR_CODES = new Map<number, ErrorCode>([
  [400, ERROR_CODES.VALIDATION_FAILED],
  [401, ERROR_CODES.AUTH_TOKEN_INVALID],
  [402, ERROR_CODES.LIMIT_EXCEEDED_STUDENT_CAP],
  [403, ERROR_CODES.AUTHZ_FORBIDDEN],
  [404, ERROR_CODES.RESOURCE_NOT_FOUND],
  [409, ERROR_CODES.CONFLICT_STATE_MISMATCH],
  [410, ERROR_CODES.TENANT_CLOSED],
  [422, ERROR_CODES.VALIDATION_FAILED],
  [429, ERROR_CODES.RATE_LIMIT_EXCEEDED],
]);

interface MappedError {
  status: ContentfulStatusCode;
  code: ErrorCode;
  detail?: string;
}

function mapError(error: unknown): MappedError {
  // Checked before the HTTPException branch it extends: authentication carries a code the status
  // alone cannot express — 401 maps to AUTH_TOKEN_INVALID by default, which would misreport an
  // expired token and send a client that only needs to refresh into a re-login loop.
  if (error instanceof AuthException) {
    return { status: 401, code: error.code, detail: error.message };
  }

  if (error instanceof CodedHttpException) {
    return {
      status: error.status,
      code: error.code,
      detail: error.localized ? undefined : error.message,
    };
  }

  if (error instanceof HTTPException) {
    const code = STATUS_ERROR_CODES.get(error.status) ?? ERROR_CODES.INTERNAL_ERROR;
    // 4xx messages are safe to echo (authored in this codebase). 5xx messages may expose
    // internal dependencies and are withheld.
    return error.status >= 500 || error.message === ""
      ? { status: error.status, code }
      : { status: error.status, code, detail: error.message };
  }

  if (error instanceof ZodError) {
    return { status: 400, code: ERROR_CODES.VALIDATION_FAILED, detail: z.prettifyError(error) };
  }

  if (isDeleteBlockedByReference(error)) {
    // A DELETE the service did not pre-check hit an ON DELETE RESTRICT foreign key: other records
    // still use the row. That is the caller's conflict, not our failure, so it gets a 409 with a
    // reason instead of a bare 500. Table and constraint names stay on the log line only.
    return {
      status: 409,
      code: ERROR_CODES.RESOURCE_IN_USE,
      detail:
        "This is still used by other records, so it can't be deleted. Remove or move what uses it first.",
    };
  }

  if (isUniqueViolation(error)) {
    // Safety net for an INSERT/UPDATE the service did not pre-check (or a race past its check):
    // the row would duplicate one that exists. Services that know which value collided throw their
    // own coded 409 first; this generic one only stops it from surfacing as a 500. The constraint
    // name stays on the log line only.
    return {
      status: 409,
      code: ERROR_CODES.CONFLICT_DUPLICATE_ENTRY,
      detail: "This would duplicate something that already exists.",
    };
  }

  // Unknown errors: nothing reaches the client. Full details are logged.
  return { status: 500, code: ERROR_CODES.INTERNAL_ERROR };
}

/** Postgres unique_violation (23505). */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23505"
  );
}

/**
 * Postgres foreign_key_violation (23503) raised by deleting a referenced row. The same SQLSTATE on
 * an INSERT pointing at a missing parent reads "insert or update on table" and is a genuine bug, so
 * it stays a 500.
 */
function isDeleteBlockedByReference(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return (
    code === "23503" &&
    typeof message === "string" &&
    message.startsWith("update or delete on table")
  );
}

function buildProblem(
  status: ContentfulStatusCode,
  code: ErrorCode,
  requestId: string,
  detail?: string,
  instance?: string,
): ApiProblem {
  return {
    type: BLANK_TYPE,
    title: STATUS_TITLES.get(status) ?? "Error",
    status,
    ...(detail === undefined ? {} : { detail }),
    ...(instance === undefined ? {} : { instance }),
    code,
    request_id: requestId,
  };
}

/**
 * Global error handler middleware.
 *
 * Intercepts all thrown errors and returns RFC 9457 problem+json responses with
 * localized messages based on the Accept-Language header.
 *
 * Every 5xx — an unknown error, or an HTTPException/CodedHttpException the code itself raised at
 * 500+ — is also reported to error monitoring, before it is logged so the log line's own forwarding
 * (index.ts) recognizes it and does not report it twice. 4xx responses are the client's mistake,
 * not ours, and stay log-only (a warn, which monitoring keeps as a breadcrumb at most).
 *
 * @param rootLogger - Logger instance for error logging
 * @param reportError - Error monitoring seam. Injected by tests; defaults to @studafy/observability's
 *   captureError, itself a no-op unless SENTRY_DSN is configured.
 * @returns Hono ErrorHandler
 *
 * @example
 * ```typescript
 * app.onError(errorHandlerMiddleware(logger));
 * ```
 */
export function errorHandlerMiddleware(
  rootLogger: Logger,
  reportError: (error: unknown, context: CaptureContext) => void = captureError,
): ErrorHandler<AppEnv> {
  return (error, c) => {
    const requestId = c.get("requestId") ?? crypto.randomUUID();
    const locale = c.get("locale") ?? "en";
    const log = c.get("log") ?? rootLogger.child({ request_id: requestId });

    const { status, code, detail: rawDetail } = mapError(error);

    // 5xx errors: never include detail (security best practice - may expose internals)
    // 4xx errors: include localized message if no custom detail provided
    const detail =
      status >= 500
        ? undefined
        : (rawDetail ?? getLocalizedMessage(code, locale as SupportedLocale));

    if (status >= 500) {
      const auth = c.get("auth");
      // Ids only: the matched route pattern (never the concrete path, which can embed a student
      // id or an email), the tenant id, and the user id — no names, no request body.
      reportError(error, {
        tags: { request_id: requestId, route: resolveRoute(c), school_id: auth?.schoolId, code },
        userId: auth?.userId ?? null,
        extra: { status, method: c.req.method },
      });
    }

    // Log the error with full details (never exposed to client)
    const emit = status >= 500 ? log.error : log.warn;
    emit({ err: error, status, code, locale }, "request failed");

    // Build the RFC 9457 response
    const problem = buildProblem(status, code, requestId, detail);

    return c.body(JSON.stringify(problem), status, {
      // c.body, not c.json: c.json hard-codes application/json. No charset parameter — RFC 9457
      // defines none, and RFC 8259 already fixes JSON as UTF-8.
      "content-type": PROBLEM_CONTENT_TYPE,
      // RFC 6750 §3 requires a challenge on a 401 from a bearer-protected resource. It is added
      // here rather than in jwtAuth.ts because a header staged on the context is discarded when a
      // middleware throws — this is the frame where the 401 response is actually constructed.
      ...(status === 401 ? { "www-authenticate": "Bearer" } : {}),
    });
  };
}

/**
 * Not-found handler for unmatched routes.
 *
 * Returns the same RFC 9457 envelope as error responses, so clients don't need to
 * special-case 404 responses. Includes a localized message when Accept-Language is set.
 */
export const notFoundHandler: NotFoundHandler<AppEnv> = (c) => {
  const requestId = c.get("requestId") ?? crypto.randomUUID();
  const locale = c.get("locale") ?? "en";
  const path = sanitizeSensitivePath(c.req.path);

  const localizedMessage = getLocalizedMessage(
    ERROR_CODES.RESOURCE_NOT_FOUND,
    locale as SupportedLocale,
  );

  return c.body(
    JSON.stringify(
      buildProblem(
        404,
        ERROR_CODES.RESOURCE_NOT_FOUND,
        requestId,
        `${localizedMessage}. The requested path ${path} does not exist.`,
        path,
      ),
    ),
    404,
    { "content-type": PROBLEM_CONTENT_TYPE },
  );
};
