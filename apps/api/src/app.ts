import { OpenAPIHono } from "@hono/zod-openapi";
import { Scalar } from "@scalar/hono-api-reference";
import { createRedMetricsMiddleware, createTracingMiddleware } from "@studafy/observability";

import { emailEventWebhookRoutes } from "./email/webhook";
import { ErpNextClient } from "./erpnext/client";
import { erpNextWebhookRoutes } from "./erpnext/webhook";
import { healthRoutes } from "./health";
import { createNoopSecurityEventSink } from "./lib/security/securityEventSink";
import { createUploadScanEnqueuer } from "./lib/storage/upload-scan";
import {
  requestIdMiddleware,
  localeMiddleware,
  loggerMiddleware,
  errorHandlerMiddleware,
  rateLimiterMiddleware,
  idempotencyMiddleware,
  notFoundHandler,
  corsMiddleware,
  csrfMiddleware,
  securityHeadersMiddleware,
  jwtAuthMiddleware,
  tenantLifecycleGuard,
  accountDeletionGuard,
  legalAcceptanceGuard,
} from "./middleware";
import { academicEquivalencyRoutes } from "./modules/academic-equivalency";
import { academicPlanRoutes, learningOutcomeRoutes } from "./modules/academic-planning";
import {
  academicYearRoutes,
  termRoutes,
  subjectRoutes,
  courseRoutes,
  classAiMaterialsRoutes,
  classRoutes,
  roomRoutes,
  sectionRoutes,
  promotionRoutes,
  enrollmentRoutes,
  studentOverviewRoutes,
  timetableRoutes,
  examRoutes,
  materialRoutes,
} from "./modules/academics";
import { assignmentRoutes } from "./modules/academics/assignments";
import { submissionRoutes } from "./modules/academics/submissions";
import { accountRoutes } from "./modules/account";
import {
  AI_EXAM_MAX_RESERVE_TOKENS,
  AI_LLM_MAX_RESERVE_TOKENS,
  aiAskHistoryRoutes,
  aiAskRoutes,
  aiConceptsRoutes,
  aiConsentGate,
  aiConsentRoutes,
  aiExamRoutes,
  aiExplainRoutes,
  aiFlashcardRoutes,
  aiModerationRoutes,
  aiPageImageRoutes,
  aiQuizRoutes,
  aiReportRoutes,
  aiMetricsRoutes,
  aiRetrievalRoutes,
  aiSummaryRoutes,
  aiSourceRoutes,
  aiStudentSelfGate,
  aiPhotoTextRoutes,
  aiUsageRoutes,
  createAiTokenMeter,
  createConceptsCache,
  createSummaryCache,
  isAiModelCallPath,
  provideAiTokenBudget,
} from "./modules/ai";
import { announcementRoutes } from "./modules/announcements";
import {
  attendanceCorrectionRoutes,
  attendanceReportRoutes,
  attendanceSessionRoutes,
  dailyRegisterRoutes,
} from "./modules/attendance";
import { auditRoutes } from "./modules/audit";
import {
  activationOAuthRoutes,
  activationRoutes,
  adminDeviceRoutes,
  configureRefreshCookie,
  createJtiDenylist,
  createSchoolStatusReader,
  createMemoryStateStore,
  createRedisStateStore,
  googleOAuthRoutes,
  jwksRoutes,
  microsoftOAuthRoutes,
  mobileActivationOAuthRoutes,
  mobileOAuthRoutes,
  mockOAuthRoutes,
  memberPasswordRoutes,
  guardianSessionRoutes,
  redisGuardianSigninLimiter,
  providerLinkRoutes,
  returningUserLoginRoutes,
  reviewLoginRoutes,
  qaLoginRoutes,
  sessionRoutes,
} from "./modules/auth";
import { bulkInviteRoutes } from "./modules/auth/invitation/bulk-invite-routes";
import { invitationRoutes } from "./modules/auth/invitation/route";
import { customListRoutes } from "./modules/custom-lists";
import { disciplineRoutes, evaluationRoutes } from "./modules/discipline";
import { examEntryRoutes } from "./modules/exam-entries";
import { examWeekRoutes } from "./modules/exam-weeks";
import { externalExamRoutes } from "./modules/external-exams";
import { createFeatureService, featureRoutes, provideFeatures } from "./modules/features";
import {
  EnvCredentialResolver,
  einvoicingRoutes,
  expenseRoutes,
  financeSupplierRoutes,
  payrollRoutes,
  bankingRoutes,
  pettyCashRoutes,
  familyAccountRoutes,
  familyFinancialViewRoutes,
  feeStructureRoutes,
  feeStructureStudentRoutes,
  financeInvoiceRoutes,
  financeBudgetRoutes,
  financeReportRoutes,
  financeStatementRoutes,
  financialHoldRoutes,
  carryOverRoutes,
  openingBalanceRoutes,
  installmentRoutes,
  lateFeeRoutes,
  onlineFeePaymentRoutes,
  paymentRoutes,
  receiptRoutes,
  paymentWebhookRoutes,
  reconciliationRoutes,
  refundRoutes,
  scholarshipRoutes,
  siblingDiscountRoutes,
  taxSettingsRoutes,
  studentAiFinanceRoutes,
  financeStudentRoutes,
  financeUnlinkedRoutes,
  refundWebhookRoutes,
  settleOnlineFeePayment,
  TenantErpNextFactory,
} from "./modules/finance";
import { erpNextAgentRoutes, FinanceActivityMarker } from "./modules/finance/erpnext-agent";
import {
  approvalQueueRoutes,
  gradebookConfigRoutes,
  gradeEntryRoutes,
  publishedGradeRoutes,
} from "./modules/grades";
import {
  gradingConfigRoutes,
  gradingCoordinatorRoutes,
  gradingCurriculumTemplateRoutes,
  gradingDiplomaRoutes,
  gradingDocumentLanguageRoutes,
  gradingMarksImportRoutes,
  gradingMarksRoutes,
  gradingPredictedGradesRoutes,
  gradingReportCardRoutes,
  gradingResultsRoutes,
  gradingTranscriptRoutes,
} from "./modules/grading";
import { graduationRequirementRoutes } from "./modules/graduation-requirements";
import { importRoutes, importSignalRoutes, structureImportRoutes } from "./modules/imports";
import { inquiryRoutes } from "./modules/inquiries";
import {
  platformLicenseBillingRoutes,
  platformLicenseConsoleRoutes,
  aiOptInRoutes,
  platformAiProgrammeRoutes,
  platformAiRevenueShareRoutes,
  platformAiRevenueShareStatementRoutes,
  platformLicenseRoutes,
  schoolAiRevenueShareRoutes,
  schoolAiRevenueShareStatementRoutes,
  schoolLicenseBillingRoutes,
  schoolLicenseRoutes,
} from "./modules/licensing";
import { uploadConsistencyRoutes } from "./modules/licensing/upload-consistency-routes";
import { messagingRoutes } from "./modules/messaging";
import { ministryExportRoutes } from "./modules/ministry-export";
import { mobileConfigRoutes, EMPTY_MOBILE_RELEASE_CONFIG } from "./modules/mobile";
import { notificationRoutes, notificationPreferencesRoutes } from "./modules/notifications";
import { platformGrantRoutes, platformRoutes, platformUserSupportRoutes } from "./modules/platform";
import { platformOpsRoutes } from "./modules/platform/ops/routes";
import { privacyRoutes } from "./modules/privacy";
import { realtimeTicketRoutes } from "./modules/realtime";
import { DEVELOPMENT_RECORD_KEYRING, recordRoutes } from "./modules/records";
import { remedialPlanRoutes } from "./modules/remedial-plans";
import { childComparisonRoutes } from "./modules/reports";
import {
  platformSchoolApplicationRoutes,
  schoolApplicantRoutes,
  schoolApplicationOAuthRoutes,
} from "./modules/school-applications";
import { schoolEventRoutes } from "./modules/school-events";
import { searchRoutes } from "./modules/search";
import { setupGuidePublicRoutes, setupGuideRoutes } from "./modules/setup";
import { storageRoutes } from "./modules/storage";
import {
  checkoutRoutes,
  schoolCheckoutRoutes,
  aiCheckoutRoutes,
  storageAddonRoutes,
  platformStorageRoutes,
  webhookRoutes,
  planRoutes,
  adminSubscriptionRoutes,
  billingOverviewRoutes,
  invoiceRoutes,
  cancellationRoutes,
  refundRequestRoutes,
  refundAdminRoutes,
  createEntitlementService,
} from "./modules/subscriptions";
import { aiStoreRoutes } from "./modules/subscriptions/store";
import { schoolClosureRoutes } from "./modules/tenancy/closure/route";
import { schoolIdentityRoutes } from "./modules/tenancy/identity/route";
import { lookupsRoutes } from "./modules/tenancy/lookups/route";
import { provisioningRoutes } from "./modules/tenancy/provisioning/route";
import { registerSchoolRoutes } from "./modules/tenancy/registration/route";
import { schoolSettingsRoutes } from "./modules/tenancy/settings/route";
import { emailVerificationRoutes } from "./modules/tenancy/verification/route";
import {
  familyRoutes,
  parentRoutes,
  userRoutes,
  studentRoutes,
  teacherRoutes,
} from "./modules/users";
import { registerOpenApiComponents } from "./openapi/components";
import { OPENAPI_DOCUMENT_CONFIG } from "./openapi/config";
import { openApiValidationHook } from "./openapi/hook";

import type { Database } from "./db";
import type { ScannerWarmup } from "./lib/scanner-warmup";
import type { SecurityEventSink } from "./lib/security/securityEventSink";
import type { StorageService } from "./lib/storage";
import type { UploadScanEnqueuer } from "./lib/storage/upload-scan";
import type { InflightTracker } from "./lifecycle";
import type { Logger } from "./logger";
import type { AppEnv } from "./middleware/requestId";
import type { AiModelTier, LlmProvider, PhotoTextReader, QueryEmbedder } from "./modules/ai";
import type { KeyStore } from "./modules/auth";
import type { FlagsService } from "./modules/flags";
import type { MobileReleaseConfig } from "./modules/mobile";
import type { PaymentProviderPort } from "./modules/subscriptions";
import type { StoreBilling } from "./modules/subscriptions/store";
import type { RedisClient } from "./redis";
import type { RecordKeyring } from "@studafy/records";

export interface AppOptions {
  isReady: () => boolean | Promise<boolean>;
  tracker: InflightTracker;
  /**
   * Root logger. Injected like isReady and tracker so tests can supply one writing to an array;
   * required rather than defaulted, because a default would write real NDJSON to stdout under
   * `bun test`.
   */
  logger: Logger;
  /** Seam for deterministic request ids in tests. Defaults to crypto.randomUUID. */
  generateRequestId?: () => string;
  /** Redis client for rate limiting and caching. Pass `null` to disable rate limiting. */
  redis?: RedisClient | null;
  /** Database client for routes that need it (webhook ingestion). Pass `null` to disable. */
  database?: Database | null;
  /** Read-replica pool for analytical routes. Defaults to database outside production. */
  readDatabase?: Database | null;
  /**
   * JWT key store for signing and JWKS endpoint.
   *
   * Pass `null` to disable both the JWKS route and the authentication middleware — without keys
   * there is nothing to verify against, and mounting the middleware anyway would answer every
   * `/api/*` request with a 503.
   */
  keyStore?: KeyStore | null;
  /** Required `iss` claim on access tokens. Threaded from env.JWT_ISSUER. */
  jwtIssuer?: string;
  /** Required `aud` claim on access tokens. Threaded from env.JWT_AUDIENCE. */
  jwtAudience?: string;
  /** Access-token lifetime in seconds. Threaded from env.JWT_ACCESS_TTL_SECONDS. */
  jwtAccessTtlSeconds?: number;
  /** Refresh-token lifetime in seconds, reapplied on every rotation. From env.JWT_REFRESH_TTL_SECONDS. */
  jwtRefreshTtlSeconds?: number;
  /**
   * Key for realtime handshake tickets (env.WS_JWT_SECRET, shared with apps/realtime). Unset leaves
   * `GET /api/realtime/ticket` unmounted, as in tests that do not exercise it.
   */
  realtimeTicketSecret?: string | null;
  /**
   * Bearer token of the ERPNext site agent (env.ERPNEXT_AGENT_TOKEN). Unset leaves
   * `/api/internal/erpnext/*` unmounted, so those paths answer 404 (docs/plans/erpnext-fly.md).
   */
  erpnextAgentToken?: string | null;
  /**
   * Where CORS and CSRF rejections are persisted (app.security_events).
   *
   * Injected rather than constructed from `database` in here, and defaulting to a no-op, for the
   * same reason `logger` is injected: the default must be the one that writes nothing, so `bun
   * test` never issues background INSERTs. src/index.ts owns the real sink and its shutdown.
   */
  securityEventSink?: SecurityEventSink | null;
  /**
   * Mount the interactive reference (`/docs`) and the served document (`/openapi.json`).
   *
   * Injected rather than read from NODE_ENV in here, like isReady and tracker, so a test can
   * exercise both arms without mutating the environment. Defaults to off: these are developer
   * tooling, and the default should be the one that exposes nothing.
   */
  docsEnabled?: boolean;
  /**
   * Feature-flag service (ST-277). Evaluates `ai.rerank` and `ai.llm` against deployment defaults
   * (`AI_RERANK_ENABLED` / `AI_LLM_ENABLED`) plus per-tenant overrides (`app.feature_flags`),
   * Redis-cached. Null (or absent) when nothing wired the service — the OpenAPI generator, bare
   * route tests — in which case every flag evaluates to its registry default: re-ranking off, LLM
   * surfaces 503 AI_LLM_DISABLED. Constructed in src/index.ts, the only place with the environment
   * and the database together.
   */
  flags?: FlagsService | null;
  /**
   * LLM provider for the gateway (ST-164). Null (or absent) when the AI_LLM_ENABLED kill switch is
   * off: the generate route still registers — so the published contract does not depend on a
   * deployment's environment, the storage-upload precedent — and answers 503 AI_LLM_DISABLED at
   * request time. Injected rather than constructed in here because building the provider needs the
   * environment and the per-school circuit breaker, both owned by src/index.ts, and so a test can
   * inject a fake.
   */
  aiLlmProvider?: LlmProvider | null;
  /**
   * Question embedder for semantic retrieval (ADR-024), built by src/index.ts when
   * AI_EMBEDDING_MODEL is set. Null (the default) keeps both retrieval surfaces lexical-only
   * (ADR-020). Never the deterministic mock outside tests: its vectors carry no meaning.
   */
  aiQueryEmbedder?: QueryEmbedder | null;
  /**
   * Reads the text in an Ask AI photo (POST /api/ai/photo-text). Built in src/index.ts from the OCR
   * environment (the bundled worker-script and traineddata in the image); null leaves the route
   * unmounted, the bare-test default.
   */
  photoTextReader?: PhotoTextReader | null;
  /**
   * Model-id overrides for the gateway's routing table (`AI_LLM_SMALL_MODEL` / `AI_LLM_LARGE_MODEL`).
   * Threaded from the environment by src/index.ts so flipping a model is an env change, not a code
   * change.
   */
  aiLlmModelOverrides?: Partial<Record<AiModelTier, string>>;
  /**
   * Seam for account activation's Microsoft OIDC verification (ST-078). Defaults to the real ST-077
   * ID-token validation; injected in tests so activation can run without a live Microsoft JWKS, the
   * same way `logger` and `securityEventSink` are injected.
   */
  microsoftIdentityVerifier?: (
    idToken: string,
    nonce: string,
  ) => Promise<{ subject: string; email: string }>;
  /**
   * Shared password for the reviewer demo tenant's email/password login (ST-303), threaded from
   * env.REVIEW_LOGIN_PASSWORD. Absent keeps POST /api/auth/login/review registered but answering 404.
   */
  reviewLoginPassword?: string;
  /** The review accounts that password may open (QA-085); absent: all. From env.REVIEW_LOGIN_ALLOWED_EMAILS. */
  reviewLoginAllowedEmails?: readonly string[];
  /**
   * Shared password for the staging QA tenants' email/password login (QA-02), threaded from
   * env.QA_LOGIN_PASSWORD, which env.ts refuses in production. Absent keeps POST /api/auth/login/qa
   * registered but answering 404.
   */
  qaLoginPassword?: string;
  /** Skips the rate limiter. Local development only (env.RATE_LIMIT_DISABLED, refused elsewhere). */
  rateLimitDisabled?: boolean;
  /**
   * Mount the bare ID-token login, POST /api/auth/login/oauth (QA-025). Off by default and never set
   * by index.ts: it trades any Studafy-audience ID token for a session, with a client-chosen nonce
   * and no server-issued state, and no client uses it (web and mobile sign in through the callback
   * and mobile-exchange flows). Only the tests of the shared returning-user login policy turn it on.
   */
  idTokenLoginEnabled?: boolean;
  /**
   * S3-compatible object storage for assignment attachments (ST-103).
   *
   * Nullable and defaulted to null, like `redis`: dev, test, and the OpenAPI generator all run
   * without a bucket. Routes that need it still register — so the published contract does not
   * depend on a deployment's environment — and answer 503 at request time. See
   * modules/academics/assignments/routes/assignment-routes.ts.
   */
  storage?: StorageService | null;
  /**
   * Hands committed uploads to the malware scanner (F-14, lib/storage/upload-scan.ts). Defaults to
   * a `scan-upload` producer on the file-scan queue when `redis` is present, and to none without it
   * (uploads then stay unserved). Tests pass a recorder.
   */
  uploadScanEnqueuer?: UploadScanEnqueuer | null;
  /**
   * Wakes the scaled-to-zero malware scanner when a material upload starts, so it boots while the
   * file uploads (lib/scanner-warmup.ts). Fire-and-forget. Absent (tests, local dev without
   * CLAMAV_HOST): no warm-up.
   */
  scannerWarmup?: ScannerWarmup | null;
  /**
   * Stripe payment provider for subscription billing.
   *
   * Nullable: when absent, checkout, portal, and webhook routes still register (so the OpenAPI
   * contract does not depend on a deployment's environment) and answer 503 at request time.
   */
  stripeProvider?: PaymentProviderPort | null;
  /**
   * Tap Payments billing adapter (ST-298), used for schools in Tap's MENA countries (see
   * modules/subscriptions/payment-provider-routing.ts). Nullable on the same terms as
   * `stripeProvider`: a Tap-region checkout or a Tap webhook answers 503 when it is absent.
   */
  tapProvider?: PaymentProviderPort | null;
  /** Countries billed through Tap (`TAP_COUNTRIES`); every other school bills through Stripe. */
  tapCountries?: ReadonlySet<string>;
  /**
   * App Store / Google Play billing of the AI add-on bought in the mobile app
   * (modules/subscriptions/store). Nullable on the same terms as the payment providers: the routes
   * register regardless and answer 503 when it is absent.
   */
  storeBilling?: StoreBilling | null;
  /**
   * Mobile release floor / latest versions served at `GET /api/mobile/config` (ST-257).
   *
   * Threaded from this service's environment by src/index.ts (`resolveMobileReleaseConfig`), so
   * raising the forced-update floor is an env change, not a code change. Defaulted to
   * `EMPTY_MOBILE_RELEASE_CONFIG` (every field `0.0.0` — "no floor"): the route mounts and answers
   * unconditionally, like the health probes, so the published contract never depends on whether a
   * deployment has set the variables.
   */
  mobileReleaseConfig?: MobileReleaseConfig;
  /**
   * The keyring that seals sensitive student and parent record values (ADR-019). Defaults to the
   * development keyring, which apps/api/src/env.ts refuses on a deployed tier; index.ts passes the
   * deployment's own.
   */
  recordKeyring?: RecordKeyring;
  /**
   * On fly.io, the name of the app running apps/realtime. Clients open the realtime socket at this
   * host's `/ws` (on AWS the ALB's path rule sends it to realtime); here a `fly-replay` header has
   * fly's proxy hand the handshake to that app before it is upgraded. Unset: no `/ws` route.
   */
  realtimeFlyApp?: string;
}

/**
 * Build the Hono application. It is deliberately free of any port binding so it can be exercised
 * directly via `app.request(...)` in tests. Every request is counted by the in-flight tracker so
 * shutdown can drain active work.
 *
 * Returns an OpenAPIHono — a Hono subclass, so every existing caller is unaffected — because the
 * OpenAPI document is generated from this app's own route registry. See src/openapi/document.ts.
 */
export function createApp({
  isReady,
  tracker,
  logger,
  generateRequestId,
  redis,
  database,
  readDatabase,
  keyStore,
  jwtIssuer = "studafy",
  jwtAudience = "studafy-api",
  jwtAccessTtlSeconds = 900,
  jwtRefreshTtlSeconds = 30 * 24 * 60 * 60,
  realtimeTicketSecret = null,
  erpnextAgentToken = null,
  securityEventSink,
  docsEnabled = false,
  flags = null,
  aiLlmProvider = null,
  aiQueryEmbedder = null,
  photoTextReader = null,
  aiLlmModelOverrides = {},
  microsoftIdentityVerifier,
  reviewLoginPassword,
  reviewLoginAllowedEmails,
  qaLoginPassword,
  rateLimitDisabled = false,
  idTokenLoginEnabled = false,
  storage = null,
  uploadScanEnqueuer,
  scannerWarmup = null,
  stripeProvider = null,
  tapProvider = null,
  tapCountries = new Set(),
  storeBilling = null,
  mobileReleaseConfig = EMPTY_MOBILE_RELEASE_CONFIG,
  recordKeyring = DEVELOPMENT_RECORD_KEYRING,
  realtimeFlyApp,
}: AppOptions): OpenAPIHono<AppEnv> {
  const eventSink = securityEventSink ?? createNoopSecurityEventSink();
  // The defaultHook makes request-validation failures throw into errorHandlerMiddleware instead of
  // being answered by @hono/zod-validator's own un-enveloped 400. Sub-apps inherit it through
  // route(), but each one passes it explicitly too, so it is also correct when unit-tested alone.
  const app = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  registerOpenApiComponents(app);

  // Outermost, and it must stay there: its `finally` has to be the last thing to run so shutdown
  // drains a request even when everything inside it fails.
  app.use("*", async (_c, next) => {
    tracker.begin();
    try {
      await next();
    } finally {
      tracker.end();
    }
  });

  // Before every other middleware: the handshake belongs to apps/realtime, which does its own
  // auth, logging and metrics. fly's proxy acts on the header and never shows this 503 to the
  // client unless the realtime app cannot be reached.
  if (realtimeFlyApp) {
    app.get("/ws", (c) => c.body(null, 503, { "fly-replay": `app=${realtimeFlyApp}` }));
  }

  // Distributed tracing (ST-260): one SERVER span per request, made active for the rest of the
  // request's async chain. Before requestIdMiddleware, which reads activeTraceFields() while
  // building its per-request logger — that only sees a span if this already ran. Before RED
  // metrics too, so the two never disagree about ordering, though nothing here depends on that.
  app.use("*", createTracingMiddleware());

  // RED metrics (ST-259): Rate/Errors/Duration per route, on @studafy/observability's own
  // Prometheus port (never this app's own PORT — see env.ts's METRICS_PORT). Placed right after
  // the inflight tracker so it measures as close to the full request as this app's middleware
  // chain allows, without disturbing that middleware's own "must stay outermost" invariant.
  app.use("*", createRedMetricsMiddleware());

  // Request ID middleware: generates unique ID per request, creates child logger, stamps X-Request-Id
  app.use("*", requestIdMiddleware({ logger, generateRequestId }));

  // CORS middleware: first of the security chain, so a preflight is answered and a disallowed
  // origin is dropped before any downstream middleware claims a connection or a lock.
  app.use("*", corsMiddleware({ eventSink }));

  // Security headers: CSP, HSTS, X-Frame-Options, and friends on every response.
  //
  // HSTS lives here rather than at the edge because fly's proxy in front of this service terminates
  // TLS and forwards plaintext to us without adding response headers, so HSTS has to be set here or
  // nowhere. See
  // docs/runbooks/edge-security.md.
  app.use("*", securityHeadersMiddleware());

  // CSRF: double-submit cookie check on state-mutating requests that are not Bearer-authenticated.
  // After CORS so preflights are already answered and never reach it.
  app.use("/api/*", csrfMiddleware({ eventSink }));

  // Locale middleware: parses Accept-Language header and attaches locale to request context
  app.use("*", localeMiddleware());

  // Structured logger middleware: logs request/response lifecycle (excludes health checks)
  app.use("*", loggerMiddleware({ logger, excludePaths: ["/healthz", "/readyz"] }));

  // JWT authentication: deny-by-default on every /api/* route, with an explicit exemption list
  // inside the middleware for endpoints that authenticate by other means (the ERPNext webhook uses
  // an HMAC signature). A new route under /api is therefore protected the moment it is mounted —
  // nobody has to remember to opt in.
  //
  // Placed after the logger so a rejected request is still logged, and deliberately *before* the
  // rate limiter: buildRateLimitKey (src/config/rateLimits.ts) keys authenticated traffic on
  // schoolId:userId and falls back to the client IP when no auth context exists, so mounting it
  // after the limiter would silently collapse every user behind a shared NAT into one bucket.
  // It also runs after csrfMiddleware, which already exempts Bearer-authenticated requests.
  // Built once and shared between the middleware that reads it and the revocation services that
  // write it (ST-072). Two clients over the same Redis would behave identically, but a single
  // instance makes it structurally impossible for the read side and the write side of the revocation
  // boundary to drift onto different connections or key prefixes.
  const jtiDenylist = redis ? createJtiDenylist(redis) : null;

  // The malware scan producer for every upload other than a material (F-14). On every request, so a
  // route that stores a file enqueues its scan through enqueueUploadScans(c, ...) after commit.
  const uploadScan =
    uploadScanEnqueuer === undefined ? createUploadScanEnqueuer(redis ?? null) : uploadScanEnqueuer;
  if (uploadScan) {
    app.use("*", async (c, next) => {
      c.set("uploadScan", uploadScan);
      await next();
    });
  }

  // OAuth state (PKCE verifier + nonce, keyed by `state`), shared by every OAuth flow below. One
  // instance because the browser flows — login, invitation activation, provider linking — all
  // return through each provider's single registered callback, which must see whatever state the
  // flow's start minted. Redis-backed whenever Redis exists, because production runs several API
  // instances and a flow's start and callback routinely land on different ones; in-memory only for
  // a process with no Redis (bare tests, the OpenAPI generator).
  const oauthStateStore = redis ? createRedisStateStore(redis) : createMemoryStateStore();

  // The entitlement service (ST-133). Shared between the JWT middleware's staleness check and any
  // route that needs to resolve entitlements, for the same reason the denylist is shared: one
  // instance makes it structurally impossible for the two sides to drift onto different key
  // prefixes. Requires a database — without one there is nothing to resolve against, and the
  // middleware degrades to the same "not enforced" warning it gives without a denylist.
  const entitlements = database
    ? createEntitlementService({ database, redis: redis ?? null, logger })
    : null;

  // Paid features (docs/billing/feature-licensing.md). Resolves through the entitlement service
  // above, so a grant change propagates on the same versioned cache. Put on every /api request so
  // any route can guard itself with requireFeature("<key>") and nothing else.
  const featureService =
    database && entitlements ? createFeatureService({ database, entitlements, logger }) : null;
  if (featureService) {
    app.use("/api/*", provideFeatures(featureService));
  }

  if (keyStore) {
    app.use(
      "/api/*",
      jwtAuthMiddleware({
        keyStore,
        denylist: jtiDenylist,
        entitlements,
        // Closing a school bumps its entitlement version; the stale tokens that produces are told the
        // school is closed (SCHOOL_SUSPENDED) instead of being sent to refresh. See school-access.ts.
        schoolStatus: database ? createSchoolStatusReader(database) : null,
        issuer: jwtIssuer,
        audience: jwtAudience,
      }),
    );
  }

  // Tenant lifecycle guard: enforces subscription state machine (ST-092). Runs after JWT auth
  // so the auth context (including subscriptionStatus claim) is available. Runs before the rate
  // limiter so lifecycle blocks short-circuit before any quota consumption.
  app.use("/api/*", tenantLifecycleGuard());

  // Account deletion guard (000143): a session signed in during a deletion's grace period may only
  // read its profile, cancel the deletion or log out. Claim-only, like the lifecycle guard.
  app.use("/api/*", accountDeletionGuard());

  // Legal acceptance guard (000188): until the user accepts the current Terms of Service and
  // Privacy Policy, the session may only read its profile, accept, manage its own deletion or log
  // out. Claim-only, like the deletion guard.
  app.use("/api/*", legalAcceptanceGuard());

  // Rate limiter middleware: token-bucket rate limiting via Redis. Registered after the logger
  // so rate-limited requests are still logged for observability, but before routes so they
  // short-circuit before any handler runs.
  if (redis && !rateLimitDisabled) {
    app.use("*", rateLimiterMiddleware({ redis, eventSink }));
  }

  // Idempotency key middleware: captures and replays POST responses for financial and import
  // endpoints. Only triggers on requests with an `Idempotency-Key` header; all others pass through.
  if (redis) {
    app.use("/api/finance/*", idempotencyMiddleware({ redis }));
    app.use("/api/imports/*", idempotencyMiddleware({ redis }));
    app.use("/api/attendance/records/batch", idempotencyMiddleware({ redis }));
  }

  app.route("/", healthRoutes(isReady, aiLlmProvider !== null && aiLlmProvider !== undefined));

  // Mobile release floor (ST-257). Public and un-scoped like the health probes — the native app
  // calls it on launch/resume, before any session exists — and mounted unconditionally so the
  // OpenAPI contract does not depend on a deployment's environment. `/api/mobile/config` is in
  // jwtAuth.ts's DEFAULT_PUBLIC_PATHS. See docs/runbooks/mobile-release.md#forced-update-floor.
  app.route("/", mobileConfigRoutes(mobileReleaseConfig));

  // ERPNext webhook ingestion — mounted only when a database is available. The route is public
  // (no auth middleware) because ERPNext authenticates via HMAC signature, not a session token.
  //
  // The payment-confirmation receiver (ST-121) is mounted alongside it and for the same reason: it
  // authenticates by HMAC over the raw body, so it must sit outside the bearer-token chain. It gets
  // its own URL rather than sharing the generic one because payment confirmation carries an SLA the
  // rest of the ingest does not, and a single-purpose path can be monitored and alerted on its own.
  // Both share one projection (modules/finance/payments/projection.ts) and one dedup table, and both
  // re-read the invoices a payment settles, which is why the ERPNext client is built here.
  //
  // Finance gateway (ST-119). A pass-through to each school's ERPNext site: ERPNext owns fee
  // validation, currency rules and totals, and this only routes, crosswalks ids, and maintains the
  // read model. The Host header selects the tenant's Frappe site, so the client is built per
  // school rather than shared. Idempotency on /api/finance/* is already wired above. Built outside
  // the finance block further down because the billing webhook also records settled online fee
  // payments in ERPNext.
  const erpnextFactory = database
    ? new TenantErpNextFactory({
        resolver: new EnvCredentialResolver({
          baseUrl: process.env.ERPNEXT_API_URL,
          apiKey: process.env.ERPNEXT_API_KEY,
        }),
        logger,
        redis,
        // Wakes a school's sleeping ERPNext site on its first finance request (erpnext-agent).
        // Needs Redis for its once-an-hour throttle; without Redis nothing is recorded.
        activity: redis ? new FinanceActivityMarker({ database, redis, logger }) : null,
      })
    : null;

  // The ERPNext site agent's internal API (docs/plans/erpnext-fly.md): creates, wakes and sleeps
  // sites. Bearer ERPNEXT_AGENT_TOKEN, platform scope, kept out of the OpenAPI document. Not mounted
  // without the token, so it answers 404.
  if (database && erpnextAgentToken) {
    app.route("/", erpNextAgentRoutes({ database, token: erpnextAgentToken }));
  }

  if (database) {
    app.route("/", erpNextWebhookRoutes(database, logger, erpnextFactory));
    app.route("/", paymentWebhookRoutes(database, logger, erpnextFactory));
    app.route("/", refundWebhookRoutes(database, logger));
  }

  // Resend email-event webhook (deliverability R-08). Mounted with the other webhooks for the
  // same reason: it authenticates by Resend's Svix signature, not by a session token, so it must sit outside the bearer-token chain. It is mounted only when a
  // database is available because ingestion writes the event ledger, suppression list, and delivery
  // status.
  if (database) {
    app.route("/", emailEventWebhookRoutes(database, logger));
  }

  // School self-registration — public, no authentication. Protected by Turnstile captcha and
  // rate limiting (auth-strict class). Needs a database to create the school, admin user,
  // and activation invitation in a single transaction.
  if (database) {
    app.route("/", registerSchoolRoutes(database, logger));
  }

  // "Talk to us" sales inquiries from the marketing site — public, no authentication. Protected by
  // Turnstile captcha and rate limiting (auth-strict class); stored for the platform console.
  if (database) {
    app.route("/", inquiryRoutes(database));
  }

  // Reference-data lookups (countries, currencies) — public, no authentication, read-only.
  // Feeds the country/currency selectors on the school self-registration form.
  if (database) {
    app.route("/", lookupsRoutes(database));
  }

  // School email verification — public, no authentication. Rate-limited (auth-strict class).
  // Verify consumes a one-time token and activates the school; resend regenerates the token.
  // Triggers async tenant provisioning (trial subscription, ERPNext bootstrap) on success.
  // Also used by school-application approval (platform console), which provisions the same way.
  const provisioningErpNextClient =
    process.env.ERPNEXT_API_URL && process.env.ERPNEXT_API_KEY
      ? new ErpNextClient({
          baseUrl: process.env.ERPNEXT_API_URL,
          apiKey: process.env.ERPNEXT_API_KEY,
        })
      : null;
  if (database) {
    app.route("/", emailVerificationRoutes(database, logger, provisioningErpNextClient));
  }

  // Guided setup: the reminder email's unsubscribe link -- public, no authentication, the emailed
  // token is the credential. Rate-limited (auth-strict class).
  if (database) {
    app.route("/", setupGuidePublicRoutes(database));
  }

  // Both payment adapters, one slot per provider. Subscription checkout and online fee collection
  // pick between them by the school's region (ST-298); each provider's webhook has its own path.
  const paymentProviders = { stripe: stripeProvider, tap: tapProvider, tapCountries };

  // Family financial view (ST-127). Reads only the local finance read models (invoice, installment,
  // and payment caches) and never calls ERPNext, so it is mounted whenever there is a database —
  // a school without ERPNext configured still gets an (empty) household view instead of a 404.
  if (database) {
    app.route("/", familyFinancialViewRoutes(database, process.env.PAYMENT_REDIRECT_BASE_URL));
    // Scholarships live in Studafy's own tables; ERPNext only sees them as an invoice's discount,
    // applied by the billing worker, so they need no ERPNext client here.
    app.route("/", scholarshipRoutes(database));
    // The sibling rule is Studafy's own, applied by the billing worker like a scholarship.
    app.route("/", siblingDiscountRoutes(database));
    // Sales tax (VAT) settings: Studafy's own too, applied by the billing worker at generation.
    app.route("/", taxSettingsRoutes(database));
    // The Student AI line on tuition (000238): the auto-billing switch and finance's list. Studafy's
    // own tables; the billing worker puts the portions on the invoices it generates.
    app.route("/", studentAiFinanceRoutes(database));
    app.route("/", financeStudentRoutes(database));
    // Students with no guardian and parents with no children: the people no family reaches.
    app.route("/", financeUnlinkedRoutes(database));
    // Receipts are rendered from the payment cache, so they need no ERPNext client either.
    app.route("/", receiptRoutes(database, storage));
    // The financial hold (000289) and the year-end carry-over (000290) read Studafy's own tables.
    app.route("/", financialHoldRoutes(database));
    app.route("/", carryOverRoutes(database));
    // Government e-invoicing (000301): settings (credentials sealed with `recordKeyring`), the
    // documents and their retry. The worker sends them; nothing here calls ERPNext.
    app.route("/", einvoicingRoutes(database, recordKeyring));
  }

  if (database && erpnextFactory) {
    app.route("/", feeStructureRoutes(database, erpnextFactory));
    app.route("/", feeStructureStudentRoutes(database));
    app.route("/", financeInvoiceRoutes(database, redis ?? null));
    app.route("/", financeReportRoutes(database, erpnextFactory, redis ?? null, storage));
    // Financial statements run by ERPNext's own reports, and budgets mirrored to ERPNext Budgets.
    app.route("/", financeStatementRoutes(database, erpnextFactory));
    app.route("/", financeBudgetRoutes(database, erpnextFactory));
    app.route("/", expenseRoutes(database, erpnextFactory, storage));
    // Suppliers (000309): ERPNext Suppliers a supplier bill names, added and edited from Studafy.
    app.route("/", financeSupplierRoutes(database, erpnextFactory));
    // Staff payroll (000296): Studafy computes it, ERPNext gets one journal per approved run and
    // one per payment. payroll:manage only; staff read their own payslips under /api/me/payslips.
    app.route("/", payrollRoutes(database, erpnextFactory, storage));
    // Bank accounts, statement imports and reconciliation, and petty cash boxes: ERPNext's ledgers
    // and its bank reconciliation, driven from Studafy (schools never log in to ERPNext).
    app.route("/", bankingRoutes(database, erpnextFactory));
    app.route("/", pettyCashRoutes(database, erpnextFactory));
    // Opening balances (000288): student balances via the billing worker, the ledger's opening JE.
    app.route("/", openingBalanceRoutes(database, erpnextFactory, redis ?? null));
    app.route("/", paymentRoutes(database, erpnextFactory));
    // Families as finance sees them: balances across children, one payment split across their
    // invoices (through the payment forwarder above), reminders and statements to guardians.
    app.route("/", familyAccountRoutes(database, erpnextFactory));
    // Online fee collection (ST-298): hosted payment for an outstanding invoice, settled by the
    // provider webhook below and recorded in ERPNext through the payment forwarder above.
    app.route("/", onlineFeePaymentRoutes(database, paymentProviders));
    app.route("/", refundRoutes(database, erpnextFactory));
    // Late fees (000300): the rule, the preview of tonight's run, the report and waivers (an
    // ERPNext credit note). The nightly job that charges them is in apps/workers.
    app.route("/", lateFeeRoutes(database, erpnextFactory));
    app.route("/", installmentRoutes(database));
    app.route("/", reconciliationRoutes(database, erpnextFactory, logger));
  }

  // JWKS endpoint — public, no authentication required. Clients fetch this to verify access tokens.
  if (keyStore) {
    app.route("/", jwksRoutes(keyStore));
  }

  // Realtime handshake tickets (QA-14). Behind the JWT boundary like every /api route, so a ticket
  // is only ever minted for a session that is valid, unrevoked and current right now.
  if (keyStore && realtimeTicketSecret) {
    app.route("/", realtimeTicketRoutes(realtimeTicketSecret));
  }

  // Invitation routes — requires database for persistence and outbox event emission.
  if (database) {
    app.route("/", invitationRoutes(database, logger));
    app.route("/", bulkInviteRoutes(database, redis ?? null));
  }

  // Session lifecycle (ST-071). Needs both a key store to mint access tokens and a database to hold
  // the refresh-token families, so it mounts only when both exist.
  //
  // /api/auth/refresh and /api/auth/logout are exempt from the authentication boundary above via
  // DEFAULT_PUBLIC_PATHS in middleware/jwtAuth.ts — they authenticate with a refresh token, and
  // requiring an access token would make them unreachable exactly when a client needs them. The
  // session enumeration and termination routes in the same sub-app are *not* exempt and run behind
  // the normal boundary.
  if (keyStore && database) {
    configureRefreshCookie(jwtRefreshTtlSeconds);
    app.route(
      "/",
      sessionRoutes(
        database,
        {
          keyStore,
          issuer: jwtIssuer,
          audience: jwtAudience,
          accessTtlSeconds: jwtAccessTtlSeconds,
          refreshTtlSeconds: jwtRefreshTtlSeconds,
        },
        jtiDenylist,
        eventSink,
      ),
    );
  }

  // Google OAuth (OIDC). Requires a database to look up oauth_identities and issue tokens, plus
  // a key store to sign the resulting access tokens.
  if (database && keyStore) {
    app.route(
      "/",
      googleOAuthRoutes(
        database,
        {
          keyStore,
          issuer: jwtIssuer,
          audience: jwtAudience,
          accessTtlSeconds: jwtAccessTtlSeconds,
          refreshTtlSeconds: jwtRefreshTtlSeconds,
        },
        logger,
        { stateStore: oauthStateStore },
      ),
    );
  }

  // Microsoft OAuth (OIDC). Same requirements as Google — database for identity lookup, key store
  // for access-token signing. Uses the Microsoft identity platform common endpoint, which accepts
  // tokens from any Entra ID tenant.
  if (database && keyStore) {
    app.route(
      "/",
      microsoftOAuthRoutes(
        database,
        {
          keyStore,
          issuer: jwtIssuer,
          audience: jwtAudience,
          accessTtlSeconds: jwtAccessTtlSeconds,
          refreshTtlSeconds: jwtRefreshTtlSeconds,
        },
        logger,
        { stateStore: oauthStateStore },
      ),
    );
  }

  // Mock OAuth (dev/E2E only). Same database and key store requirements as Google/Microsoft above.
  // Inert by default: getMockOAuthConfig() (mock-config.ts) is null unless MOCK_OAUTH_ISSUER_URL /
  // MOCK_OAUTH_REDIRECT_URI are both set AND the environment is non-production, so mounting this
  // unconditionally is the same posture Google and Microsoft already take when their own env vars
  // are absent — a route that 404s per request, not one whose presence depends on a deployment. Also
  // mounts the mock IdP itself at /mock-idp on this same app — see mock-route.ts's own comment.
  if (database && keyStore) {
    app.route(
      "/",
      mockOAuthRoutes(
        database,
        {
          keyStore,
          issuer: jwtIssuer,
          audience: jwtAudience,
          accessTtlSeconds: jwtAccessTtlSeconds,
          refreshTtlSeconds: jwtRefreshTtlSeconds,
        },
        logger,
        { stateStore: oauthStateStore },
      ),
    );
  }

  // School sign-up applications (website "Sign up"): a prospective school owner signs in with
  // Google or Microsoft, which yields an applicant session cookie rather than a Studafy session, and
  // submits their school's details and proof of ownership for review in the platform console. The
  // OAuth endpoints sit under the public /api/auth/oauth prefix; the applicant endpoints under
  // /api/school-applications/me authenticate by that cookie (jwtAuth.ts public, csrf.ts exempt).
  if (database && keyStore) {
    const applicantSession = { keyStore, issuer: jwtIssuer, audience: jwtAudience };
    app.route(
      "/",
      schoolApplicationOAuthRoutes(database, applicantSession, logger, {
        stateStore: oauthStateStore,
      }),
    );
    app.route("/", schoolApplicantRoutes(database, storage, applicantSession));
  }

  // Mobile OAuth (system-browser PKCE flow). Same database and key store requirements as the
  // browser-redirect routes above. Returns JSON instead of HTTP redirects.
  if (database && keyStore) {
    app.route(
      "/",
      mobileOAuthRoutes(
        database,
        {
          keyStore,
          issuer: jwtIssuer,
          audience: jwtAudience,
          accessTtlSeconds: jwtAccessTtlSeconds,
          refreshTtlSeconds: jwtRefreshTtlSeconds,
        },
        logger,
        { stateStore: oauthStateStore },
      ),
    );
  }

  // Account activation (ST-078). Consumes an invitation, provisions the user, links the OAuth
  // identity, and issues the first session token pair in one transaction. Public like the OAuth
  // callbacks (the invitation token is the credential), and needs a database plus a key store to mint
  // that first token pair.
  if (database && keyStore) {
    const sessionTokenConfig = {
      keyStore,
      issuer: jwtIssuer,
      audience: jwtAudience,
      accessTtlSeconds: jwtAccessTtlSeconds,
      refreshTtlSeconds: jwtRefreshTtlSeconds,
    };
    app.route(
      "/",
      activationRoutes(
        database,
        sessionTokenConfig,
        logger,
        microsoftIdentityVerifier ? { verifyMicrosoftIdentity: microsoftIdentityVerifier } : {},
      ),
    );
    // Browser-redirect arm of the same flow: /start + /invitation/callback give an invited user the
    // full-page OAuth round trip and run activation server-side (see activation-oauth-routes.ts).
    app.route("/", activationOAuthRoutes({ stateStore: oauthStateStore }));
    // Mobile arm (ST-215): the native app drives the same PKCE exchange itself and gets the
    // result as JSON with channel=mobile, instead of a redirect + HttpOnly cookie (see
    // mobile-activation-oauth-routes.ts).
    app.route(
      "/",
      mobileActivationOAuthRoutes(database, sessionTokenConfig, logger, {
        stateStore: oauthStateStore,
      }),
    );
  }

  // Returning-user OAuth login (ST-079). Authenticates an active user via a verified Microsoft
  // OIDC id_token, matches against oauth_identities, enforces tenant suspension policy, and
  // issues session tokens. Public like the OAuth callbacks — the id_token is the credential.
  // Test-only since QA-025 (see idTokenLoginEnabled): a deployed API does not mount it.
  if (database && keyStore && idTokenLoginEnabled) {
    app.route(
      "/",
      returningUserLoginRoutes(
        database,
        {
          keyStore,
          issuer: jwtIssuer,
          audience: jwtAudience,
          accessTtlSeconds: jwtAccessTtlSeconds,
          refreshTtlSeconds: jwtRefreshTtlSeconds,
        },
        logger,
        microsoftIdentityVerifier ? { verifyMicrosoftIdentity: microsoftIdentityVerifier } : {},
      ),
    );
  }

  // Reviewer demo tenant login (ST-303). Email + shared password, only for the school flagged
  // is_review_tenant; delegates to the same post-authentication path as the OAuth login above.
  if (database && keyStore) {
    app.route(
      "/",
      reviewLoginRoutes(
        database,
        {
          keyStore,
          issuer: jwtIssuer,
          audience: jwtAudience,
          accessTtlSeconds: jwtAccessTtlSeconds,
          refreshTtlSeconds: jwtRefreshTtlSeconds,
        },
        reviewLoginPassword,
        reviewLoginAllowedEmails,
      ),
    );
  }

  // Staging QA tenant login (QA-02). Email + shared password, only for schools flagged is_qa_tenant;
  // same post-authentication path as the review login above.
  if (database && keyStore) {
    app.route(
      "/",
      qaLoginRoutes(
        database,
        {
          keyStore,
          issuer: jwtIssuer,
          audience: jwtAudience,
          accessTtlSeconds: jwtAccessTtlSeconds,
          refreshTtlSeconds: jwtRefreshTtlSeconds,
        },
        qaLoginPassword,
      ),
    );
  }

  // Member-ID + password sign-in and password change for students, parents, teachers and attendance
  // officers (000141); see routes/member-password-routes.ts. Redis also backs its per-member-ID and
  // platform-wide sign-in budgets (QA-11), on top of the per-IP limiter above.
  if (database && keyStore) {
    app.route(
      "/",
      memberPasswordRoutes(
        database,
        {
          keyStore,
          issuer: jwtIssuer,
          audience: jwtAudience,
          accessTtlSeconds: jwtAccessTtlSeconds,
          refreshTtlSeconds: jwtRefreshTtlSeconds,
        },
        rateLimitDisabled ? null : (redis ?? null),
        eventSink,
        jtiDenylist,
      ),
    );
    // "Add <child> to this phone" (000217): a parent puts a linked child's own account on the phone.
    app.route(
      "/",
      guardianSessionRoutes(
        database,
        {
          keyStore,
          issuer: jwtIssuer,
          audience: jwtAudience,
          accessTtlSeconds: jwtAccessTtlSeconds,
          refreshTtlSeconds: jwtRefreshTtlSeconds,
        },
        redisGuardianSigninLimiter(rateLimitDisabled ? null : (redis ?? null)),
      ),
    );
  }

  // OAuth provider linking (R-03). Lets authenticated users link a second provider for lockout
  // resilience, and admins unlink providers. Needs database for identity CRUD and the state store
  // for the linking OAuth flow.
  if (database && keyStore) {
    app.route("/", providerLinkRoutes(database, { stateStore: oauthStateStore }));
  }

  // Administrative device revocation (ST-072). Needs only a database — it revokes and denylists but
  // never mints, so no key store is involved. Mounted under /api/admin, inside the authentication
  // boundary above, and additionally gated per-route on PERMISSIONS.USER_SUSPEND by
  // middleware/authz.ts. It is the first surface in this app that acts on a user other than the
  // caller; see the header of routes/admin-device-routes.ts.
  if (database) {
    app.route("/", adminDeviceRoutes(database, jtiDenylist));
  }

  // School settings (GET/PATCH /api/schools/current/settings). Authenticated, admin-only,
  // web-channel only. Needs database for settings CRUD and audit logging.
  if (database) {
    app.route("/", schoolSettingsRoutes(database));
  }

  // School identity (GET/PATCH /api/schools/current/identity, PUT/DELETE .../identity/logo): the
  // name, address, phone and logo the school shows on its documents. Admin-only, web-channel only.
  // `storage` carries the logo; without it the text fields still work and a logo upload answers 503.
  if (database) {
    app.route("/", schoolIdentityRoutes(database, storage));
  }

  // The caller's own school (GET /api/schools/current, any member, any channel) and closing it
  // (POST /api/schools/current/closure, ORG_ADMIN, mobile + web): archives the school, revokes every
  // session in it and bumps its entitlement version so outstanding access tokens die at once. Data
  // is retained. Stripe pauses students' AI add-ons, as a platform archive does.
  if (database) {
    app.route(
      "/",
      schoolClosureRoutes({
        database,
        redis: redis ?? null,
        paymentProvider: stripeProvider,
        logger,
      }),
    );
  }

  // User management & administration (ST-093). CRUD endpoints for managing school users,
  // role assignments, and deactivation with session/invitation revocation. Gated on USER_*
  // and ROLE_* permissions, with web-only channel guard on all mutations.
  if (database) {
    app.route("/", userRoutes(database, jtiDenylist, recordKeyring));
  }

  // In-app notification inbox (ST-142). The authenticated user's own notifications: keyset-paginated
  // list, unread count, and mark-read/mark-all-read. No permission or channel guard — RLS fences
  // every row to its owner, so no role can reach anyone else's inbox, and mark-read must work from
  // mobile. Read-state mutations return the new unread count and raise notification.read /
  // notification.allRead outbox events for cross-device badge sync.
  if (database) {
    app.route("/", notificationRoutes(database));
  }

  // Notification preferences (ST-143). The authenticated user's own per-type, per-channel toggles,
  // digest mode on eligible types, and personal attendance-alert threshold. Self-service on the
  // caller's own rows for the same RLS reason as the inbox routes above; mandatory types and digest
  // eligibility are rejected with 422 here and rejected again by CHECK constraints in the database
  // (migration 000083), so the rule holds regardless of caller.
  if (database) {
    app.route("/", notificationPreferencesRoutes(database));
  }

  // Guided setup (000274): each school role's setup checklist, computed from the school's data, its
  // skips and the reminder-email switches. Gated on setupGuide:use; the school-wide switch on
  // organization:manageSettings.
  if (database) {
    app.route("/", setupGuideRoutes(database));
  }

  // Student profiles (CRUD). Demographics, guardians, and admission data with finance-visible
  // field projection and role-based view scoping. Gated on STUDENT_* permissions.
  if (database) {
    app.route("/", studentRoutes(database, recordKeyring));
    app.route("/", familyRoutes(database));
  }

  // School-defined student and parent records (docs/modules/student-records.md): templates,
  // answers, sensitive reveals and documents. `storage` carries document files; without it,
  // document routes answer 503 while the rest works.
  if (database) {
    app.route("/", recordRoutes(database, storage, recordKeyring));
  }

  // Custom lists (docs/modules/custom-lists.md): school-defined tables for data Studafy has no
  // section for, rows optionally linked to a person or class. `recordKeyring` seals sensitive cells.
  if (database) {
    app.route("/", customListRoutes(database, recordKeyring));
  }

  // Student CSV import (upload → validate → confirm → async processing), its history, original
  // files (`storage`; without it imports work but no original is kept) and unmapped columns applied
  // to records later (`recordKeyring` seals sensitive values). Gated on STUDENT_IMPORT permission.
  // Idempotency key middleware pre-wired on /api/imports/*. The platform-wide unmapped header count
  // is platform:read only.
  if (database) {
    app.route("/", importRoutes(database, redis ?? null, storage, recordKeyring));
    app.route("/", importSignalRoutes(database));
    // School structure import (grades, sections, subjects, who teaches what): additive only.
    app.route("/", structureImportRoutes(database));
  }

  // Teacher profiles (CRUD). Employment data with role-based view scoping. Admin full CRUD,
  // teacher self-view of own profile read-only. Gated on TEACHER_* permissions.
  if (database) {
    app.route("/", teacherRoutes(database));
  }

  // The parent directory: contact details, Studafy ID and children of every parent, for the
  // principal's and admin's Parents page. Gated on user:read, web only.
  if (database) {
    app.route("/", parentRoutes(database));
  }

  // Academic year & term management (ST-091). Full CRUD plus a rollover action that transitions
  // academic years and archives enrollments atomically. Authenticated and tenant-scoped.
  if (database) {
    app.route("/", academicYearRoutes(database));
    app.route("/", termRoutes(database));
  }

  // Subject & course catalog (CRUD). Subjects are top-level catalog entities; courses belong
  // to a subject. Delete archives instead of hard-deleting when referenced by dependents.
  if (database) {
    app.route("/", subjectRoutes(database));
    app.route("/", courseRoutes(database));
  }

  // Class delivery & enrollment management. Classes represent scheduled course offerings;
  // enrollments bind students to classes with capacity enforcement and transfer history.
  if (database) {
    app.route("/", classRoutes(database));
    app.route("/", enrollmentRoutes(database));
    app.route("/", studentOverviewRoutes(database));
  }

  // Grades and sections (the "Grade 10 - Section C" a timetable is built for), and placing students
  // in a section, which enrolls them into its classes. Writes gated on TIMETABLE_MANAGE.
  if (database) {
    app.route("/", sectionRoutes(database));
  }

  // Moving students to the next year after results are finalized: preview proposed destinations,
  // then apply them in batches. Web only; TIMETABLE_MANAGE and ACADEMIC_CONFIG_MANAGE.
  if (database) {
    app.route("/", promotionRoutes(database));
  }

  // Room directory (read-only). Rooms are provisioned during school setup; this only exposes the
  // list so the timetable builder can resolve names and offer a picker (ST-191).
  if (database) {
    app.route("/", roomRoutes(database));
  }

  // Timetable builder: draft version management, slot CRUD with teacher/room conflict
  // detection, approval workflow, and copy-from-previous-term.
  if (database) {
    app.route("/", timetableRoutes(database));
  }

  // Assignments (ST-103). Teacher CRUD scoped to the classes they teach, a student view scoped to
  // active enrolments, and file attachments served as short-lived pre-signed URLs. Gated on
  // ASSIGNMENT_* permissions per method; `storage` may be null, in which case the attachment
  // endpoints answer 503 and download URLs come back null.
  if (database) {
    app.route("/", assignmentRoutes(database, storage));
  }

  // Submissions (ST-104). Student hand-in with atomic resubmission and database-derived late
  // flagging, teacher grading with a draft/publish split, and attachments the owning student
  // controls. Gated on SUBMISSION_* permissions per method; `storage` is nullable on the same
  // terms as the assignments module above.
  if (database) {
    app.route("/", submissionRoutes(database, storage));
  }

  // Exam scheduling: CRUD with timetable conflict warnings, gradebook weight linkage,
  // and student/parent visibility via RLS.
  if (database) {
    app.route("/", examRoutes(database));
  }

  // Academic grading (000160). Year-scoped grade defaults with section overrides, structured
  // assessments and marks, finalized result snapshots, report cards and certificates. Every
  // calculation goes through @studafy/grading-engine. Gated per route on academicConfig:*,
  // grade:*, approval:review, result:finalize and academicCertificate:issue, and per row on the
  // section and subject a teacher teaches.
  if (database) {
    app.route("/", gradingConfigRoutes(database));
    app.route("/", gradingMarksRoutes(database));
    // Import marks from Excel: template, upload -> preview, confirm through saveMarks (000282).
    app.route("/", gradingMarksImportRoutes(database));
    app.route("/", gradingResultsRoutes(database));
    app.route("/", gradingTranscriptRoutes(database));
    // Report card comments, attendance and conduct (000209).
    app.route("/", gradingReportCardRoutes(database));
    // Arabic + English documents: the language each document type is issued in (000264).
    app.route("/", gradingDocumentLanguageRoutes(database));
    // External exams and test scores: SAT, IELTS, IGCSE finals... (000255).
    app.route("/", externalExamRoutes(database));
    // Exam entries: sessions of those exams and the students entered for them (000262).
    app.route("/", examEntryRoutes(database));
    // Predicted grades (000254).
    app.route("/", gradingPredictedGradesRoutes(database));
    // Subject coordinators (000261).
    app.route("/", gradingCoordinatorRoutes(database));
    // IB Diploma total: core grades and the predicted total (000263).
    app.route("/", gradingDiplomaRoutes(database));
    // Curriculum templates (IGCSE, IB, American...) applied to a year's grades.
    app.route("/", gradingCurriculumTemplateRoutes(database));
    // Graduation requirements: the credits, subjects, GPA and exams a diploma needs (000258).
    app.route("/", graduationRequirementRoutes(database));
    // Ministry results export: configurable templates over finalized results (000265).
    // `recordKeyring` opens a sensitive national ID for a download (ADR-019).
    app.route("/", ministryExportRoutes(database, recordKeyring));
    // Exam weeks: exam periods, their timetable, rooms, seating and invigilators (000266).
    app.route("/", examWeekRoutes(database));
    // Remedial plans for struggling students: plans, follow-up and suggestions (000269).
    app.route("/", remedialPlanRoutes(database));
    // Learning outcomes and their achievement; lesson and term plans with review (000268).
    app.route("/", learningOutcomeRoutes(database));
    app.route("/", academicPlanRoutes(database));
    // Tawjihi equivalency estimates and multi-year results (000267).
    app.route("/", academicEquivalencyRoutes(database));
  }

  // Gradebook configuration (ST-112). Weighted assessment categories per gradebook and
  // versioned grading schemes per term. Gated on GRADE_READ/GRADE_UPDATE permissions
  // and class-level teacher authorization.
  if (database) {
    app.route("/", gradebookConfigRoutes(database));
  }

  // Grade entry (ST-113). Teacher draft grade entry with bulk cell updates, max_score
  // validation, updated_at concurrency guard, and submission status transitions. Gated on
  // GRADE_READ / GRADE_UPDATE permissions and class-level teacher authorization.
  if (database) {
    app.route("/", gradeEntryRoutes(database, redis ?? null));
  }

  // Published grades (ST-116). Student/parent-only snapshots with explicit relationship
  // authorization, synchronous term summaries, and optional Redis cache-aside reads.
  if (database) {
    app.route("/", publishedGradeRoutes(database, redis ?? null, logger));
  }

  // Approval queue — unified pending-approvals feed for administrators. Queries grade
  // submissions (status = submitted) and timetable versions (status = pending) into a single
  // list with type-specific diff payloads. Bulk decision delegates to the existing grade and
  // timetable decision functions with per-item partial-failure reporting. Gated on
  // APPROVAL_REVIEW permission (ORG_ADMIN+).
  if (database) {
    app.route("/", approvalQueueRoutes(database, redis ?? null));
  }

  // Attendance sessions (ST-107). Idempotent session management per class period with
  // batch record-keeping. Gated on ATTENDANCE_RECORD_CREATE permission.
  if (database) {
    app.route("/", attendanceSessionRoutes(database, redis ?? null));
    // Attendance mode, school days and daily section registers (000280).
    app.route("/", dailyRegisterRoutes(database, redis ?? null));
  }

  // Attendance corrections (ST-109). Amends submitted records into an immutable version chain and
  // exposes that chain. Gated on ATTENDANCE_RECORD_CORRECT / ATTENDANCE_RECORD_READ, with
  // ATTENDANCE_CORRECTION_OVERRIDE deciding whether a caller may correct past the school's window.
  if (database) {
    app.route("/", attendanceCorrectionRoutes(database, redis ?? null));
    app.route(
      "/",
      attendanceReportRoutes(database, readDatabase ?? database, redis ?? null, storage),
    );
    app.route("/", childComparisonRoutes(database, readDatabase ?? database));
  }

  // Audit explorer (ST-046x). Paged, filterable reads of the school's audit log plus an async CSV
  // export job, all gated on AUDIT_LOG_READ / AUDIT_LOG_EXPORT. Each paged read writes its own
  // 'read' audit row (target_table 'audit_logs') inside the same transaction.
  if (database) {
    app.route("/", auditRoutes(database, redis ?? null, storage));
  }

  // Data subject request tooling (ST-268). Files a GDPR export or erasure request for one user and
  // reports its status; apps/workers/src/queues/maintenance drains the queue this enqueues onto.
  // Gated on PRIVACY_DSR_MANAGE (ORG_ADMIN/SUPER_ADMIN only).
  if (database) {
    app.route("/", privacyRoutes(database, redis ?? null, storage));
  }

  // Self-service account deletion (App Store 5.1.1(v), Play data deletion). Authentication only —
  // the caller is always the subject. Signs out, detaches from the school, stops AI billing and
  // files the erasure the maintenance worker drains. SIWA revocation is null until Sign in with
  // Apple exists and stores tokens (see modules/account/apple-token-revoker.ts).
  if (database) {
    app.route("/", accountRoutes(database, redis ?? null, jtiDenylist));
  }

  // The caller's paid features (GET /api/me/features), for the web and mobile apps. Authentication
  // only -- the caller is always the subject.
  if (featureService) {
    app.route("/", featureRoutes());
  }

  // School feature licenses and seats (docs/billing/feature-licensing.md, session 2): the school's
  // seat management (/api/school/license, license:read/manage) and the super admin's license console
  // (/api/platform/schools/{schoolId}/licenses, platform:read/manage). A seat given to someone who
  // pays personally stops that renewal through the provider: Stripe, and Google Play when the store
  // is configured.
  if (database) {
    const licensingDeps = {
      database,
      redis: redis ?? null,
      providers: { stripe: stripeProvider, googlePlay: storeBilling?.google ?? null },
      logger,
      storage,
    };
    // Student AI content bonus (phase 4): upload consistency per class, teacher and school, read by
    // the school (license:read) and the super admin (platform:read). Before the routes below, so its
    // own guards are the ones that answer for its paths.
    app.route("/", uploadConsistencyRoutes(licensingDeps));
    app.route("/", schoolLicenseRoutes(licensingDeps));
    app.route("/", platformLicenseRoutes(licensingDeps));
    // Session 3: pricing, quotes, invoices and bank-transfer payments. `storage` carries transfer
    // receipts; null answers 503 on the receipt routes only.
    app.route("/", schoolLicenseBillingRoutes(licensingDeps));
    app.route("/", platformLicenseBillingRoutes(licensingDeps));
    // Session 4: the console's feature catalog, tiers, cross-school licenses and change requests,
    // a school's license overview, and usage next to license revenue.
    app.route("/", platformLicenseConsoleRoutes(licensingDeps));
    // The Student AI programme's settings (000234): global and per-school versions, and the values a
    // licence was signed with.
    app.route("/", platformAiProgrammeRoutes(licensingDeps));
    // Student AI opt-in (000235): the school's windows, opt-ins and programme seats, and a parent's
    // opt-in for their own children.
    app.route("/", aiOptInRoutes(licensingDeps));
    // The Student AI revenue share (000237): the console's ledger, measurements, recompute and
    // payouts, and the school's own read (aiRevenueShare:read).
    app.route("/", platformAiRevenueShareRoutes(licensingDeps));
    app.route("/", schoolAiRevenueShareRoutes(licensingDeps));
    // The Student AI weekly statements (000251): the super admin's approval queue and the school's
    // own read.
    app.route("/", platformAiRevenueShareStatementRoutes(licensingDeps));
    app.route("/", schoolAiRevenueShareStatementRoutes(licensingDeps));
  }

  // Announcement management (ST-194). Compose/publish admin- and role/class-targeted notices, with
  // scheduled publishing (apps/workers/src/queues/announcements' sweep claims due rows) and history
  // reach stats off app.announcement_recipients. Gated on NOTIFICATION_MANAGE.
  if (database) {
    app.route("/", announcementRoutes(database));
  }

  // School calendar entries (holidays, events, meetings, exam periods) shown beside terms and class
  // exams. Read on calendarEvent:read, managed on calendarEvent:manage (PRINCIPAL, ORG_ADMIN).
  if (database) {
    app.route("/", schoolEventRoutes(database));
    // Parent<->teacher messaging (000127): participant-only threads; sends rate-limited per user.
    // `storage` carries message images (000134); null keeps text-only messaging working.
    app.route("/", messagingRoutes(database, redis ?? null, storage));
  }

  // Discipline incidents and actions: teacher reporting, principal management (actions,
  // resolution, severity), and parent visibility of own child's resolved incidents per
  // school policy flag. All mutations are audited.
  if (database) {
    app.route("/", disciplineRoutes(database));
  }

  // Teacher evaluations: principal evaluation cycles with criteria templates, scoring,
  // narrative, and share-with-teacher toggle. Principal-only mutations, teacher read
  // access to shared evaluations. All mutations are audited.
  if (database) {
    app.route("/", evaluationRoutes(database));
  }

  // Learning materials: CRUD, pre-signed upload flow, AI visibility toggle.
  // Storage client is optional — upload endpoints return 503 when unconfigured. Redis is optional
  // the same way: when absent, confirm still flips the material to 'scanning' but no scan job is
  // enqueued.
  if (database) {
    app.route("/", materialRoutes(database, storage, redis ?? null, { scannerWarmup }));
    // Per-class "use this class's materials with the AI study assistant" setting (000196). Turning
    // it back on enqueues ingestion, so it takes Redis the same optional way.
    app.route("/", classAiMaterialsRoutes(database, redis ?? null));
  }

  // Global search (ST-278). Role-scoped Postgres full-text search across students, users,
  // invoices, and materials, grouped per type. Depends on the student records, user, finance, and
  // materials modules above only for the tables it reads (app.students, app.users,
  // app.invoice_cache, app.materials) -- it registers its own route and needs nothing from their
  // route factories. Section visibility is decided per request from the caller's own permissions
  // (STUDENT_READ / USER_READ / BILLING_READ / MATERIAL_READ); no mount-time guard is possible
  // since every authenticated caller may call it, just with a different subset of sections
  // populated.
  if (database) {
    app.route("/", searchRoutes(database));
  }

  // Generic object storage gateway (SAD §22). Content-class-gated pre-signed upload + confirm,
  // reusing the temp/ -> permanent/ scheme the assignments/submissions/materials flows use, plus a
  // pre-signed download leg (5-minute URLs) whose row-scope check is a tenant-scoped query under
  // RLS. The upload endpoints are database-free, so they mount regardless of the database guard;
  // `storage` is nullable and the endpoints answer 503 when it is absent. The download route is
  // registered only when a database is present, since it cannot verify row scope without one.
  // Authorization is per content class, asserted in the handler via requirePermissionIn() (or
  // hasPermission() where a class's permission is any-of).
  app.route("/", storageRoutes(storage, database, { scannerWarmup }));

  // Tenant provisioning status & manual trigger (ST-089). Authenticated and admin-scoped.
  // Provides read access to provisioning status and manual provisioning trigger.
  if (database) {
    app.route("/", provisioningRoutes(database, logger));
  }

  // Stripe subscription billing. Routes register even without a provider so the OpenAPI contract
  // is stable; they answer 503 at request time when the provider is absent.
  if (database) {
    app.route("/", planRoutes(database));
    app.route("/", checkoutRoutes(database, paymentProviders));
    app.route("/", schoolCheckoutRoutes(database, paymentProviders));
    app.route("/", aiCheckoutRoutes(database, paymentProviders));
    // The school's paid storage add-on (000205), sold to principals and admins.
    app.route("/", storageAddonRoutes(database, paymentProviders));
    // The same add-on in the platform console: its invoices, incidents and refunds.
    app.route("/", platformStorageRoutes(database, paymentProviders));
    // The same add-on bought in the mobile app through Apple / Google, and their notifications.
    app.route("/", aiStoreRoutes(database, storeBilling, logger));
    // The event sink is threaded in so a rejected webhook signature rides the same ST-082 alerting
    // path as a CSRF or rate-limit rejection, rather than a second one invented for billing.
    app.route(
      "/",
      webhookRoutes(database, paymentProviders, logger, {
        eventSink,
        redis,
        settleFeePayment: erpnextFactory
          ? (provider, event) =>
              settleOnlineFeePayment(database, erpnextFactory, logger, provider, event)
          : undefined,
      }),
    );
    app.route("/", adminSubscriptionRoutes(database, stripeProvider, logger));
    // Studafy platform console (/api/platform/*): every school's lifecycle, per-school feature
    // flags, plans and platform settings, for Studafy staff. Gated on platform:read/manage, which
    // only SUPER_ADMIN holds. Stripe is the provider whose AI subscriptions a suspension pauses.
    app.route(
      "/",
      platformRoutes({
        database,
        redis: redis ?? null,
        paymentProvider: stripeProvider,
        logger,
        storage,
      }),
    );
    // Manual grants (000211): storage caps and feature tiers given by hand, e.g. after a cash
    // payment. `storage` carries the optional receipt; null answers 503 only when one is attached.
    app.route(
      "/",
      platformGrantRoutes({ database, redis: redis ?? null, storage: storage ?? null, logger }),
    );
    // Per-account support actions in the console (re-invite, sign out everywhere, unlock,
    // deactivate/reactivate, read-only panel). platform:read / platform:manage; no impersonation.
    app.route("/", platformUserSupportRoutes({ database, denylist: jtiDenylist, logger }));
    // Console operations: Studafy-wide banners, the staff activity log, system health and the
    // cross-school flag view; plus GET /api/platform-banners, which every signed-in client reads.
    app.route(
      "/",
      platformOpsRoutes({
        database,
        redis: redis ?? null,
        flags,
        stripeLivemode: stripeProvider?.livemode,
      }),
    );
    // The console's school sign-up review queue; approval creates and provisions the school.
    app.route(
      "/",
      platformSchoolApplicationRoutes({
        database,
        storage,
        logger,
        erpNextClient: provisioningErpNextClient,
      }),
    );
    // School billing portal (ST-137): current plan/seats/cancellation overview, invoices read
    // through to the provider, and end-of-period cancellation. The payment-method portal session
    // link already exists at POST /api/subscriptions/portal (checkoutRoutes above).
    app.route("/", billingOverviewRoutes(database));
    app.route("/", invoiceRoutes(database, paymentProviders));
    app.route("/", cancellationRoutes(database, paymentProviders));
    // Subscription refund requests: filed from the billing pages (school plan) or the AI add-on page,
    // reviewed in the platform console (/api/platform/refund-requests, platform:read/manage).
    app.route("/", refundRequestRoutes(database, paymentProviders));
    app.route("/", refundAdminRoutes(database, paymentProviders));
  }

  // AI access and token budget. Each AI route guards itself with requireFeature("ai_tutor" |
  // "study_tools") (docs/billing/feature-licensing.md), which replaced the ST-155 entitlement gate,
  // then aiTokenBudget(), which keeps that gate's monthly token budget. Mounted only when both a
  // database (to resolve features) and Redis (to meter the token budget) are present. The budget
  // deliberately does not fail open like rate limiting: an admitted request it could not meter
  // would spend unbilled budget, so the whole surface is absent rather than un-metered.
  if (database && redis && entitlements && featureService) {
    const aiMeter = createAiTokenMeter({ redis });
    // Retrieval embeds questions with aiQueryEmbedder when index.ts built one (ADR-024): the
    // semantic leg then compares them with chunks the ingestion worker embedded by the same model.
    // Without one, both retrieval surfaces below run the keyword leg alone (ADR-020).
    // A per-student AI route is the student's own: refused for anyone else in the school before
    // consent, quota or the handler run.
    app.use("/api/ai/students/:studentId/*", aiStudentSelfGate({ database }));
    // Third-party data-sharing consent (ST-305). Registered first so a route that would send user
    // data to the model provider is refused before quota is reserved or a prompt is built.
    app.use("/api/ai/*", aiConsentGate({ database }));
    app.use(
      "/api/ai/*",
      provideAiTokenBudget({
        meter: aiMeter,
        // The LLM gateway (ST-164) can generate up to 16,384 output tokens, which no default-size
        // hold can cover, so the generate path resolves the worst-case hold (AI_LLM_MAX_RESERVE_TOKENS).
        // The ask path (ST-165) bounds its grounded prompt with AI_ASK_SOURCE_LIMIT × the chunk text
        // cap plus the question, so it is held at the same worst case — see config.ts. The summarize
        // path (the material-summarizer) likewise feeds an open-ended generation and is held at the
        // same worst case — its input is bounded (AI_SUMMARY_CHUNK_LIMIT × chunk cap), but its output
        // ceiling still exceeds any default-size hold, and a summary that raced its reservation would
        // trip the meter's out-of-range guard. Key-concept extraction (ST-169) is held at the same
        // worst case for the same reason -- see config.ts's AI_CONCEPTS_* reservation math -- it
        // reuses the summary loader's input budget and caps its JSON output. Quiz generation (ST-167)
        // is held at the same worst case for the same reason -- see config.ts's AI_QUIZ_* reservation
        // math -- but only the generate path (POST .../quizzes); grading (POST .../quizzes/{quizId}/grade)
        // makes no LLM call and stays on the default hold. Flashcard deck generation (ST-168) is held
        // at the same worst case for the same reason -- see config.ts's AI_FLASHCARD_* reservation
        // math -- but only the generate path (POST .../decks); the review paths (GET/POST
        // .../decks/{deckId}/review) make no LLM call and stay on the default hold. Simplified
        // explanations (ST-170) are held at the same worst case for the same reason -- their single
        // passage is bounded (AI_EXPLAIN_MAX_INPUT_CHARS), but the open-ended rewrite's output
        // ceiling still exceeds any default-size hold. Exam mode (ST-171) is different in kind, not
        // degree: create (POST .../exams) does not call the model itself -- generation runs in a
        // worker -- so there is no post-hoc usage to meter. It holds AI_EXAM_MAX_RESERVE_TOKENS and
        // commits the exam's worst case in full at create time instead (see config.ts and
        // docs/rag/exam-mode.md), a larger ceiling than every synchronous surface's shared
        // AI_LLM_MAX_RESERVE_TOKENS because its scope (up to AI_EXAM_MAX_MATERIALS materials,
        // AI_EXAM_MAX_QUESTIONS items) is deliberately bigger than a single quiz's, and because it
        // prepays submit's short-answer judge call. get/start/submit (.../exams/{examId}[/start|
        // /submit]) stay on the default hold and settle it at zero -- submit's judge was prepaid, so
        // a submit can never be refused for budget.
        resolveReserveTokens: (c) => {
          if (c.req.path.endsWith("/exams")) return AI_EXAM_MAX_RESERVE_TOKENS;
          return isAiModelCallPath(c.req.path) ? AI_LLM_MAX_RESERVE_TOKENS : undefined;
        },
      }),
    );
    app.route("/", aiUsageRoutes({ meter: aiMeter }));
    if (photoTextReader) {
      app.route("/", aiPhotoTextRoutes({ reader: photoTextReader, redis }));
    }
    // AI data-sharing consent (ST-305): the disclosure, grant, and withdrawal. Not behind
    // requireFeature -- it never reaches the provider, and withdrawal must work without an add-on.
    app.route("/", aiConsentRoutes({ database }));
    // Retrieval (ST-162; semantic per ADR-024 when an embedder is wired, else lexical per ADR-020). Mounted under the same gate so a search
    // reserves and commits the caller's AI quota, and only when the gate's dependencies (a database
    // for entitlements, Redis for the meter) exist — the retrieval surface must never run un-metered. Cross-encoder
    // re-ranking (ST-163) rides the `ai.rerank` feature flag: off (the default), the route returns
    // the raw RRF ranking; on, the deterministic re-ranker is constructed inside the route factory
    // and applied per request, so a flipped per-tenant override lands on the next read.
    app.route(
      "/",
      aiRetrievalRoutes({
        database,
        embedder: aiQueryEmbedder,
        flags,
      }),
    );
    // The raw LLM gateway (ST-164, POST /api/ai/students/{studentId}/generate) is deliberately not
    // mounted (QA-030): it passed a caller's prompt and system prompt straight to the provider with
    // no moderation and let the caller choose the model tier. No client used it; every product
    // feature has its own moderated route. aiGatewayRoutes stays for a future staff-only use.
    // Ask AI streaming (ST-165). Mounted under the same gate so a grounded answer reserves and
    // commits the caller's AI quota, and only when the gate's dependencies exist — the ask surface
    // must never run un-metered. The provider may be null on the same kill-switch terms as the
    // gateway: the route still registers and answers 503 AI_LLM_DISABLED at request time.
    app.route(
      "/",
      aiAskRoutes({
        database,
        provider: aiLlmProvider,
        flags,
        embedder: aiQueryEmbedder,
        modelOverrides: aiLlmModelOverrides,
      }),
    );
    // Ask AI chat history: read-only, so behind the feature check but not the token budget.
    app.route("/", aiAskHistoryRoutes({ database }));
    // The pages Ask AI answers cite, as pictures (rendered on demand by the derivations worker).
    // Reads plus a render enqueue, no model call: behind the feature check, not the token budget.
    app.route("/", aiPageImageRoutes({ database, storage, redis }));
    // A student's own AI sources (000232): their files and photos, and their assignments, used by
    // every tool below wherever a study material goes. Nothing here calls the model or spends
    // tokens, so it sits behind the AI feature check only; the tools that read a source keep their
    // own gate, quota and usage meter. Uploads take the material pipeline (scan, then ingestion).
    app.route("/", aiSourceRoutes({ database, storage, redis, scannerWarmup }));
    // Study-material summarizer. Mounted under the same gate so a generated summary reserves and
    // commits the caller's AI quota, and only when the gate's dependencies exist — the summarize
    // surface must never run un-metered. The provider may be null on the same kill-switch terms as
    // the gateway. A Redis-backed cache (createSummaryCache, sharing the gate's redis client)
    // serves repeat summaries of the same material to the same student with a zero-token commit;
    // it is an accelerator — a miss or a Redis error regenerates.
    app.route(
      "/",
      aiSummaryRoutes({
        database,
        provider: aiLlmProvider,
        flags,
        cache: createSummaryCache(redis),
        modelOverrides: aiLlmModelOverrides,
      }),
    );
    // Key-concept extraction (ST-169). Mounted under the same gate so a generated concept list
    // reserves and commits the caller's AI quota, and only when the gate's dependencies exist --
    // the concepts surface must never run un-metered. The provider may be null on the same
    // kill-switch terms as the gateway. A Redis-backed cache (createConceptsCache, sharing the
    // gate's redis client) serves repeat concept lists of the same material to the same student
    // with a zero-token commit; it is an accelerator -- a miss or a Redis error regenerates.
    app.route(
      "/",
      aiConceptsRoutes({
        database,
        provider: aiLlmProvider,
        flags,
        cache: createConceptsCache(redis),
        modelOverrides: aiLlmModelOverrides,
      }),
    );
    // Simplified explanations (ST-170). Mounted under the same gate so a generated explanation
    // reserves and commits the caller's AI quota, and only when the gate's dependencies exist --
    // the explain surface must never run un-metered. The provider may be null on the same
    // kill-switch terms as the gateway. Explanations are deliberately not cached: a paraphrase is
    // only as useful as it is freshly faithful to one student's retrieval.
    app.route(
      "/",
      aiExplainRoutes({
        database,
        provider: aiLlmProvider,
        flags,
        modelOverrides: aiLlmModelOverrides,
      }),
    );
    // Quiz generation and grading (ST-167). Mounted under the same gate so a generated quiz reserves
    // and commits the caller's AI quota, and only when the gate's dependencies exist -- generation
    // must never run un-metered. The provider may be null on the same kill-switch terms as the
    // gateway; grading makes no provider call at all and is unaffected by the kill switch.
    app.route(
      "/",
      aiQuizRoutes({
        database,
        provider: aiLlmProvider,
        flags,
        modelOverrides: aiLlmModelOverrides,
      }),
    );
    // Flashcard deck generation and spaced-repetition reviews (ST-168). Mounted under the same gate
    // so a generated deck reserves and commits the caller's AI quota, and only when the gate's
    // dependencies exist -- generation must never run un-metered. The provider may be null on the
    // same kill-switch terms as the gateway; the review paths make no provider call at all and are
    // unaffected by the kill switch.
    app.route(
      "/",
      aiFlashcardRoutes({
        database,
        provider: aiLlmProvider,
        flags,
        modelOverrides: aiLlmModelOverrides,
      }),
    );
    // Exam mode (ST-171). Mounted under the same gate so create reserves and commits the caller's
    // AI quota, and only when the gate's dependencies exist -- generation must never run
    // un-metered. Generation never calls the model on the request path: create only enqueues onto
    // QUEUE_NAMES.AI_EXAM_GENERATION for apps/workers/src/queues/exam-generation to consume --
    // `redis` backs that queue's producer, on the same terms every other BullMQ producer in this app
    // is constructed inside its own route factory (see finance/reports/routes.ts). `provider` is
    // used only by submit's bounded short-answer judge, prepaid at create; null (the kill switch) or
    // the `ai.llm` flag off skips the judge and keeps the normalized exact-match grade.
    app.route(
      "/",
      aiExamRoutes({
        database,
        redis,
        provider: aiLlmProvider,
        flags,
        modelOverrides: aiLlmModelOverrides,
      }),
    );
    // AI content reporting and the moderation queue (ST-306). Students report any AI output; the
    // school's moderators work the queue. Neither calls the model or spends quota, so neither is
    // behind requireFeature or the token budget: reporting stays available after an add-on lapses
    // and admins without one can moderate. The report route reads summaries from
    // the same Redis cache the summarizer writes -- it is the only place a summary's text exists.
    app.route("/", aiReportRoutes({ database, summaryCache: createSummaryCache(redis) }));
    app.route("/", aiModerationRoutes({ database }));
    // AI metrics dashboard (ST-155). Cross-tenant per-tenant usage and cost metrics for the
    // platform team. SUPER_ADMIN only, no quota consumption — the route reads the durable ledger
    // via withSystemTx (same cross-tenant mechanism as the webhook processor). Not behind
    // requireFeature or the token budget.
    app.route("/", aiMetricsRoutes({ database }));
  }

  // The document and the reference site that reads it. Off by default and disabled in production:
  // Scalar's page pulls its bundle from a CDN, and production has no reason to depend on a third
  // party for a page it does not need. Registered from the same OPENAPI_DOCUMENT_CONFIG that
  // scripts/generate-openapi.ts uses, so the served document and the committed one cannot disagree.
  //
  // Both are registered after the routes they describe: OpenAPIHono.route() copies a sub-app's
  // definitions into this app's registry at mount time, and doc31 reads that registry.
  if (docsEnabled) {
    app.doc31("/openapi.json", OPENAPI_DOCUMENT_CONFIG);
    app.get("/docs", Scalar({ url: "/openapi.json", pageTitle: "Studafy API" }));
  }

  // One error envelope for the whole app, for both the ways a request can fail: no route matched it,
  // or a handler threw. Registered last for readability only: Hono attaches these to the app rather
  // than to the middleware chain, so registration order does not affect either.
  app.notFound(notFoundHandler);
  app.onError(errorHandlerMiddleware(logger));

  return app;
}
