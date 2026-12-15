import {
  initErrorMonitoring,
  startMetricsServer,
  startQueueGauges,
  startTracing,
} from "@studafy/observability";

import { createRedisConnection } from "./connection";
import { closeWorkerPools, createPool } from "./db/pool";
import { databaseUrlFrom, loadEnv } from "./env";
import { evaluateHealth, startHealthServer, startHeartbeat } from "./health";
import { workerLogger } from "./log";
import { startBillingPipelineGauges } from "./metrics/billing-pipeline";
import { scheduleAnnouncementPublishJob } from "./queues/announcements";
import {
  scheduleCostReportJobs,
  scheduleDunningJob,
  scheduleTapRenewalJob,
  scheduleLicenseJobs,
  scheduleSeatReconciliationJob,
  scheduleStorageQuotaReconciliationJob,
  scheduleStorageDuplicateResolverJob,
  scheduleFinanceReconciliationJob,
  scheduleLateFeeAndEInvoiceJobs,
} from "./queues/billing";
import { startEntitlementInvalidator } from "./queues/entitlements";
import { scheduleAbandonedImportSweepJob } from "./queues/imports";
import {
  scheduleAccountDeletionSweepJob,
  scheduleAiMessageRetentionSweepJob,
  scheduleChunkReembedSweepJob,
  scheduleIpAddressRetentionSweepJob,
  scheduleStuckUploadScanSweepJob,
  scheduleAbandonedMaterialSweepJob,
  scheduleDataRetentionSweepJob,
  schedulePartitionMaintenanceJob,
  scheduleRecordRetentionSweepJob,
  scheduleClosureSweepJob,
} from "./queues/maintenance";
import {
  createEmailSender,
  removeRetiredDigestSchedulers,
  startEmailDispatcher,
  TokenBucket,
} from "./queues/notifications/email";
import { createFcmSender } from "./queues/notifications/push";
import { startPushConsumer } from "./queues/notifications/push-consumer";
import { startSchoolEventNotifier } from "./queues/notifications/school-events";
import { scheduleSetupRemindersJob } from "./queues/notifications/setup-reminders-scheduler";
import { startRelay } from "./queues/outbox-relay";
import { scheduleReportExpiryJob } from "./queues/reports";
import { QUEUE_REGISTRY } from "./registry";
import { applyS3CredentialAliases } from "./s3-credentials";
import { drainThenClose, startWorkers } from "./worker";

import type { RelayHandle } from "./queues/outbox-relay/relay";

// Fail fast: an invalid environment throws EnvValidationError here, before any Redis connection opens.
const env = loadEnv();
// Before any S3 client resolves credentials: the R2 keys arrive as S3_*, the SDK reads AWS_*.
applyS3CredentialAliases();

// Sentry error monitoring — null (and every reporting call a no-op) when SENTRY_DSN is unset. Before
// startTracing(), for the context-manager ordering apps/api/src/index.ts's own call documents.
// Failed jobs are reported by worker.ts's runMonitoredJob, warn/error logs by log.ts.
const errorMonitoring = initErrorMonitoring({
  dsn: env.SENTRY_DSN,
  environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
  release: env.RELEASE_VERSION,
  serviceName: env.SERVICE_NAME,
});

// Prometheus-format metrics (ST-259), on its own port — must run before startWorkers()/worker.ts's
// createBullmqWorker records anything, since an OTel instrument stays bound to whichever meter
// created it and this call is what registers the real global MeterProvider (see
// packages/observability/src/redMetrics.ts).
const metricsServer = startMetricsServer({
  serviceName: env.SERVICE_NAME,
  port: env.METRICS_PORT,
  host: env.METRICS_HOST,
});

// Distributed tracing (ST-260), same ordering requirement — before startWorkers()/worker.ts's
// createBullmqWorker calls trace.getTracer(). Null when OTEL_EXPORTER_OTLP_ENDPOINT is unset.
const tracing = startTracing({
  serviceName: env.SERVICE_NAME,
  // See apps/api/src/index.ts's own comment on this same `|| undefined`.
  otlpEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT || undefined,
});

const connection = createRedisConnection(env);
const workers = startWorkers(QUEUE_REGISTRY, connection);
// Queue depth (ST-259) and backlog age (ST-262), observed lazily on every scrape from one shared
// set of read-only Queue handles. A dedicated Redis connection: BullMQ's own connection option for
// a Queue handle must not be the same object a Worker mutates the mode of (see
// createRedisConnection's own callers elsewhere in this file for the same "one connection per
// BullMQ client" convention).
const queueMetricsConnection = createRedisConnection(env);
const queueGauges = startQueueGauges(
  QUEUE_REGISTRY.map((definition) => definition.name),
  queueMetricsConnection as never,
);

/**
 * A dedicated pool for one of the long-lived polling loops below. Through createPool(), like the
 * process-wide pool, so it carries the same TLS settings (QA-066: DATABASE_CA_CERT was dropped
 * here before, leaving these loops to the system trust store alone).
 */
function loopPool(max: number) {
  return createPool(databaseUrlFrom(env), { max, databaseCaCert: env.DATABASE_CA_CERT });
}

// Payment pipeline liveness (ST-262): `app.billing_events`' unresolved tail, read on every scrape.
// Its own small pool, like every other polling loop in this file — the scrape path must never wait
// behind a job processor for a connection, and vice versa. `max: 1` because there is exactly one
// in-flight query at a time (one scrape, one callback) and a second connection would only sit idle.
const billingPipelineDb = loopPool(1);
const billingPipelineGauges = startBillingPipelineGauges({
  db: billingPipelineDb,
  logger: workerLogger,
});

// Outbox relay: separate polling loop alongside BullMQ workers. Uses its own postgres and Redis
// connections because the BullMQ connection is tied to the queue DB and the relay needs pub/sub.
// SCHOOL_IDS is an override, not a requirement. It was previously the only source, which meant the
// relay did not start at all unless it was set — and it is absent from the ECS task definition, so
// the relay has never run in production and every pub/sub consumer downstream of it has been inert.
// Falling back to app.schools (a global, RLS-free table) makes the relay self-configuring, and
// re-reading it each cycle means a newly registered school no longer waits for a worker restart.
const configuredSchoolIds = env.SCHOOL_IDS.split(",").filter(Boolean);
const relayDb = loopPool(2);
const relayRedis = createRedisConnection(env);

let relayHandle: RelayHandle | null = null;

void relayRedis.connect().then(() => {
  relayHandle = startRelay({
    db: relayDb,
    redis: relayRedis,
    config: {
      batchSize: 100,
      // Idle cycles back off 0.5 s -> 5 s (queues/poll-loop.ts). ST-133's <5 s SLA rests on the
      // entitlement invalidator below, not on this lossy pub/sub fast path.
      pollIntervalMs: 500,
      maxIdleIntervalMs: 5_000,
      schoolIds: configuredSchoolIds.length > 0 ? configuredSchoolIds : null,
    },
    logger: workerLogger,
  });
});

// Entitlement invalidation (ST-133): the durable consumer the propagation SLA rests on. Started
// unconditionally, like the email dispatcher and unlike the relay above, because losing an
// invalidation means serving a canceled school until the cache TTL expires.
const entitlementDb = loopPool(2);
const entitlementRedis = createRedisConnection(env);
const entitlementInvalidator = startEntitlementInvalidator({
  db: entitlementDb,
  redis: entitlementRedis,
  config: {
    batchSize: env.ENTITLEMENT_BATCH_SIZE,
    pollIntervalMs: env.ENTITLEMENT_POLL_INTERVAL_MS,
    // Idle backoff ceiling: the worst-case wait for a new event, so it stays well under the <5 s SLA.
    maxIdleIntervalMs: 2_000,
    concurrency: 16,
  },
  logger: workerLogger,
});

// Email channel: a second polling loop that consumes email-relevant outbox events directly, on its
// own postgres pool, pacing sends through an in-process token bucket. databaseUrlFrom() — not the
// raw DATABASE_URL default — so a deployed worker honours the discrete production DB settings.
const emailDb = loopPool(4);
const emailLogger = {
  info: (fields: Record<string, unknown>, msg: string) =>
    console.log(JSON.stringify({ ...fields, msg })),
  warn: (fields: Record<string, unknown>, msg: string) =>
    console.warn(JSON.stringify({ ...fields, msg })),
  error: (fields: Record<string, unknown>, msg: string) =>
    console.error(JSON.stringify({ ...fields, msg })),
};
const emailDispatcher = startEmailDispatcher({
  db: emailDb,
  sender: createEmailSender(env, emailLogger),
  limiter: new TokenBucket(env.EMAIL_MAX_RATE_PER_SECOND),
  config: {
    batchSize: env.EMAIL_BATCH_SIZE,
    pollIntervalMs: env.EMAIL_POLL_INTERVAL_MS,
    maxIdleIntervalMs: 5_000,
    ratePerSecond: env.EMAIL_MAX_RATE_PER_SECOND,
    frontendUrl: env.FRONTEND_URL,
  },
  logger: emailLogger,
});

// School-event notices: assignment.published, submission.graded, attendance.sessionSubmitted,
// material.published and marks.released outbox rows become inbox notifications for the students and parents concerned. Its own pool, like
// the other always-on consumers; idle cycles back off to one discovery statement every 5 s.
const notifyDb = loopPool(2);
const schoolEventNotifier = startSchoolEventNotifier({ db: notifyDb, logger: workerLogger });

// Push for every inbox notification (messages, announcements, fees, attendance, school events):
// before this only the grades dispatcher ever reached a phone.
const pushDb = loopPool(2);
const pushConsumer = startPushConsumer({
  db: pushDb,
  sender: createFcmSender(env, workerLogger),
  logger: workerLogger,
});

// Liveness (QA-046): /healthz for Fly's check and a heartbeat line every minute for the Axiom
// absence alert. A loop with no completed cycle for 5 minutes, or a BullMQ worker that stopped, is
// unhealthy. The slowest healthy loop idles at most a few seconds between cycles.
const startedAt = Date.now();
const evaluateWorkersHealth = () =>
  evaluateHealth({
    loops: [
      ...(relayHandle
        ? [{ name: "outbox-relay", lastCycleAt: () => relayHandle!.lastCycleAt() }]
        : []),
      { name: "email-dispatcher", lastCycleAt: () => emailDispatcher.lastCycleAt() },
      { name: "entitlement-invalidator", lastCycleAt: () => entitlementInvalidator.lastCycleAt() },
      { name: "school-event-notifier", lastCycleAt: () => schoolEventNotifier.lastCycleAt() },
      { name: "push-consumer", lastCycleAt: () => pushConsumer.lastCycleAt() },
    ],
    workers: workers.map((worker, index) => ({
      name: QUEUE_REGISTRY[index]?.name ?? `worker-${index}`,
      isRunning: () => worker.isRunning?.() ?? true,
    })),
    now: Date.now(),
    startedAt,
    staleAfterMs: 5 * 60_000,
  });
const healthServer = startHealthServer({
  port: env.WORKERS_HEALTH_PORT,
  evaluate: evaluateWorkersHealth,
});
const heartbeat = startHeartbeat({
  intervalMs: 60_000,
  evaluate: evaluateWorkersHealth,
  logger: workerLogger,
});

// Studafy sends no notification email, so the daily digest emails are retired. Their BullMQ Job
// Schedulers outlive the code that registered them, so every boot removes them (a no-op once gone).
// See email/retired-digests.ts.
const digestRedis = createRedisConnection(env);
void removeRetiredDigestSchedulers(digestRedis)
  .catch((err: unknown) =>
    workerLogger.warn(
      { err },
      "could not remove the retired digest schedulers; retrying next boot",
    ),
  )
  .finally(() => digestRedis.disconnect());

// Dunning scheduler: idempotently register the daily 04:00 grace-period sweep on the billing queue.
const dunningRedis = createRedisConnection(env);
void scheduleDunningJob(dunningRedis).then(() => dunningRedis.disconnect());

// Tap renewal scheduler (ST-298): idempotently register the daily 03:00 renewal run, an hour before
// the dunning sweep so tonight's exhausted renewals are already in grace when it runs.
const tapRenewalRedis = createRedisConnection(env);
void scheduleTapRenewalJob(tapRenewalRedis).then(() => tapRenewalRedis.disconnect());

// School license schedulers (docs/billing/feature-licensing.md, session 3): idempotently register the
// hourly lifecycle run (:05; expire licenses and quotes, mark invoices overdue), the hourly reminders
// (:20, after it) and the monthly usage-period start (00:05 on the 1st) on the billing queue.
const licenseJobsRedis = createRedisConnection(env);
void scheduleLicenseJobs(licenseJobsRedis).then(() => licenseJobsRedis.disconnect());

// Seat-reconciliation scheduler (ST-136): idempotently register the daily 05:00 seat sweep on the
// billing queue, an hour after the dunning sweep so a school suspended overnight is no longer
// `active` and is skipped.
const seatReconciliationRedis = createRedisConnection(env);
void scheduleSeatReconciliationJob(seatReconciliationRedis).then(() =>
  seatReconciliationRedis.disconnect(),
);

// Storage-quota reconciliation scheduler (ST-16x): idempotently register the daily 06:00 storage
// sweep on the billing queue, after the dunning and seat sweeps so it sees the post-suspension
// bucket state.
const storageQuotaReconciliationRedis = createRedisConnection(env);
void scheduleStorageQuotaReconciliationJob(storageQuotaReconciliationRedis).then(() =>
  storageQuotaReconciliationRedis.disconnect(),
);

// Duplicate storage subscription resolver (000219): idempotently register the 10-minute run that
// cancels and refunds a storage subscription a newer purchase replaced.
const storageDuplicateResolverRedis = createRedisConnection(env);
void scheduleStorageDuplicateResolverJob(storageDuplicateResolverRedis).then(() =>
  storageDuplicateResolverRedis.disconnect(),
);

// Finance reconciliation scheduler: idempotently register the daily 02:30 run of apps/api's
// finance reconciliation (ERPNext vs installment_cache), before the school day and the billing sweeps.
const financeReconciliationRedis = createRedisConnection(env);
void scheduleFinanceReconciliationJob(financeReconciliationRedis).then(() =>
  financeReconciliationRedis.disconnect(),
);

// Late fees (000300, daily 01:30 UTC) and e-invoicing submissions (000301, every 5 minutes):
// idempotently registered on the billing queue. Both do nothing for a school that has not turned
// the feature on.
const lateFeeAndEInvoiceRedis = createRedisConnection(env);
void scheduleLateFeeAndEInvoiceJobs(lateFeeAndEInvoiceRedis).then(() =>
  lateFeeAndEInvoiceRedis.disconnect(),
);

// Cost-report scheduler (ST-293): idempotently register the daily 06:15 cost-total log line and
// the monthly 07:30-on-the-1st full cost report on the billing queue, after the dunning, seat and
// storage-quota sweeps so its AI-usage totals reflect the day's post-reconciliation state.
const costReportRedis = createRedisConnection(env);
void scheduleCostReportJobs(costReportRedis).then(() => costReportRedis.disconnect());

// Report-expiry scheduler (ST-175): idempotently register the daily 07:00 purge of expired report
// artifacts on the reports queue. Attendance objects are already covered by the `reports/` bucket
// lifecycle rule; this closes the gap for the legacy `tenant-<schoolId>/reports/` finance keys.
const reportExpiryRedis = createRedisConnection(env);
void scheduleReportExpiryJob(reportExpiryRedis).then(() => reportExpiryRedis.disconnect());

// Abandoned-import sweep scheduler (ST-190 follow-up): idempotently register the daily 08:00 purge
// of student-CSV imports that were uploaded but never confirmed, on the imports queue.
const abandonedImportSweepRedis = createRedisConnection(env);
void scheduleAbandonedImportSweepJob(abandonedImportSweepRedis).then(() =>
  abandonedImportSweepRedis.disconnect(),
);

// Announcement publish-sweep scheduler (ST-194): idempotently register the every-5-minutes claim of
// due `scheduled` announcements on the notifications queue, so a scheduled announcement publishes
// close to its chosen instant without a school having to depend on someone opening the admin UI.
const announcementPublishRedis = createRedisConnection(env);
void scheduleAnnouncementPublishJob(announcementPublishRedis).then(() =>
  announcementPublishRedis.disconnect(),
);

// Guided-setup reminder scheduler (000274): idempotently register the daily 07:00 UTC (10:00 in
// Jordan) run on the notifications queue that queues the setup reminder emails.
const setupRemindersRedis = createRedisConnection(env);
void scheduleSetupRemindersJob(setupRemindersRedis).then(() => setupRemindersRedis.disconnect());

// Tenant-closure sweep scheduler (ST-268): idempotently register the daily 08:30 sweep on the
// maintenance queue, after dunning and seat reconciliation so a school suspended overnight is
// already `closed` before this sweep looks for it.
const closureSweepRedis = createRedisConnection(env);
void scheduleClosureSweepJob(closureSweepRedis).then(() => closureSweepRedis.disconnect());

// Partition maintenance scheduler: idempotently register the daily 02:15 creation of the coming
// months' partitions of app.audit_logs and the attendance tables, which have no default partition.
const partitionMaintenanceRedis = createRedisConnection(env);
void schedulePartitionMaintenanceJob(partitionMaintenanceRedis).then(() =>
  partitionMaintenanceRedis.disconnect(),
);

// Data retention scheduler (docs/modules/data-retention.md): idempotently register the daily 03:15
// deletion of security events, sales inquiries, rejected school applications and in-app
// notifications past 12 months, and of export bundles 30 days after their request finished.
const dataRetentionRedis = createRedisConnection(env);
void scheduleDataRetentionSweepJob(dataRetentionRedis).then(() => dataRetentionRedis.disconnect());

// Ask AI message retention scheduler (ST-309): idempotently register the daily 08:45 purge of
// app.ai_messages rows past their 90-day `expires_at` on the maintenance queue.
const aiMessageRetentionRedis = createRedisConnection(env);
void scheduleAiMessageRetentionSweepJob(aiMessageRetentionRedis).then(() =>
  aiMessageRetentionRedis.disconnect(),
);

// Chunk re-embed scheduler (ADR-024): idempotently register the half-hourly re-embed of material
// chunks whose vectors are not from the live embedding model. Without AI_EMBEDDING_MODEL each run
// returns at once ("no embedding model configured").
const chunkReembedRedis = createRedisConnection(env);
void scheduleChunkReembedSweepJob(chunkReembedRedis).then(() => chunkReembedRedis.disconnect());

// IP address retention scheduler (docs/modules/account-deletion.md "IP addresses"): idempotently
// register the daily 03:45 removal of IP addresses older than 90 days from session rows and security
// events on the maintenance queue -- a quiet slot between the 03:00 Tap renewal and 04:00 dunning.
const ipAddressRetentionRedis = createRedisConnection(env);
void scheduleIpAddressRetentionSweepJob(ipAddressRetentionRedis).then(() =>
  ipAddressRetentionRedis.disconnect(),
);

// Upload-scan sweep scheduler (QA-055): idempotently register the 15-minute re-enqueue of uploads
// stuck in `scanning` or left `unscanned` on the maintenance queue.
const stuckScanRedis = createRedisConnection(env);
void scheduleStuckUploadScanSweepJob(stuckScanRedis).then(() => stuckScanRedis.disconnect());
// Abandoned material sweep scheduler: idempotently register the daily 04:20 deletion of material
// uploads never confirmed after 24 hours and of failed materials left for 14 days, with their files.
const abandonedMaterialRedis = createRedisConnection(env);
void scheduleAbandonedMaterialSweepJob(abandonedMaterialRedis).then(() =>
  abandonedMaterialRedis.disconnect(),
);

// Sensitive record retention scheduler (docs/modules/student-records.md "Retention"):
// idempotently register the daily 08:50 deletion of sensitive answers past their retention period.
const recordRetentionRedis = createRedisConnection(env);
void scheduleRecordRetentionSweepJob(recordRetentionRedis).then(() =>
  recordRetentionRedis.disconnect(),
);

// Account-deletion sweep scheduler (000143): idempotently register the daily 09:00 run of every
// self-service deletion whose 14-day grace period has ended.
const accountDeletionSweepRedis = createRedisConnection(env);
void scheduleAccountDeletionSweepJob(accountDeletionSweepRedis).then(() =>
  accountDeletionSweepRedis.disconnect(),
);

console.log(
  `Workers started for queues: ${QUEUE_REGISTRY.map((definition) => definition.name).join(", ")} (${env.NODE_ENV})`,
);

let shuttingDown = false;

const shutdown = (signal: string) => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  console.log(`Received ${signal}, waiting for active jobs to finish…`);
  heartbeat.stop();
  healthServer.stop();

  // Loops and jobs drain together, bounded by SHUTDOWN_TIMEOUT_MS (kept under Fly's kill_timeout in
  // infra/fly/workers.toml); nothing below closes until both have (QA-047).
  void drainThenClose({
    loops: [
      ...(relayHandle ? [relayHandle] : []),
      emailDispatcher,
      entitlementInvalidator,
      schoolEventNotifier,
      pushConsumer,
    ],
    workers,
    timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
    close: async () => {
      connection.disconnect();
      relayRedis.disconnect();
      entitlementRedis.disconnect();
      await relayDb.end({ timeout: 5 });
      await emailDb.end({ timeout: 5 });
      await entitlementDb.end({ timeout: 5 });
      await notifyDb.end({ timeout: 5 });
      await pushDb.end({ timeout: 5 });
      // The process-wide pools every job processor borrows (db/pool.ts) — after the drain above.
      await closeWorkerPools();
      // startQueueGauges() was given queueMetricsConnection as a live IORedis instance rather
      // than plain connection options, so BullMQ treats it as externally owned and never closes it
      // itself — queue.close() only stops the per-queue Queue wrapper. Closing it here is what
      // actually releases the socket.
      await queueGauges.close();
      queueMetricsConnection.disconnect();
      billingPipelineGauges.close();
      await billingPipelineDb.end({ timeout: 5 });
      await metricsServer.shutdown();
      await tracing?.shutdown();
      // Last, so a failure reported while jobs were draining still goes out before the exit.
      await errorMonitoring?.shutdown();
      console.log("Shutdown complete.");
      process.exit(0);
    },
  });
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
