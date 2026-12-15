import { createHash } from "node:crypto";

import { JOB_NAMES, QUEUE_NAMES } from "@studafy/constants";
import { injectTraceContext } from "@studafy/observability";
import { resolveRecordKeyring } from "@studafy/records";
import { Queue } from "bullmq";

import { createRedisConnection } from "./connection";
import { workerPool, workerReadPool } from "./db/pool";
import { databaseUrlFrom, loadEnv, readDatabaseUrlFrom } from "./env";
import { workerLogger } from "./log";
import { createOpenAiCompatibleEmbeddingProvider } from "./queues/ai-ingestion/embedding";
import { enqueueAiIngestion } from "./queues/ai-ingestion/enqueue";
import { createTenantSemaphore } from "./queues/ai-ingestion/semaphore";
import { processIngestJob } from "./queues/ai-ingestion/worker";
import { publishDueAnnouncements } from "./queues/announcements";
import { billingDeadLetterListener, processBillingJob } from "./queues/billing";
import {
  createDerivationS3,
  processMaterialDerivation,
  processMaterialPageRender,
} from "./queues/derivations";
import { createAnthropicClient } from "./queues/exam-generation/anthropic-client";
import { processExamGeneration } from "./queues/exam-generation/worker";
import { purgeAbandonedStudentImports } from "./queues/imports/abandoned-import-sweep";
import { purgeExpiredImportSources } from "./queues/imports/import-source-retention-sweep";
import { backfillUnmappedColumns } from "./queues/imports/unmapped-columns-backfill";
import { processStudentImport } from "./queues/imports/worker";
import { processMaintenanceJob } from "./queues/maintenance";
import { processAttendanceAlert } from "./queues/notifications/attendance-alert.worker";
import { processBulkInvite } from "./queues/notifications/bulk-invite-processor";
import { deadLetterListener, isTerminalFailure } from "./queues/notifications/dead-letter";
import { processNotificationDelivery } from "./queues/notifications/delivery.worker";
import {
  DELIVERY_JOB_OPTIONS,
  processNotificationDispatch,
} from "./queues/notifications/dispatcher.worker";
import {
  RETIRED_DIGEST_JOB_NAMES,
  skipRetiredDigestJob,
} from "./queues/notifications/email/retired-digests";
import { createFcmSender } from "./queues/notifications/push";
import { runSetupReminders } from "./queues/notifications/setup-reminders";
import { processReportJob } from "./queues/reports";
import { createReportS3 } from "./queues/reports/report-s3";
import {
  CLAMD_STARTUP_WAIT_MS,
  createScanS3,
  isUploadScanJob,
  materialScanFailedListener,
  processMaterialScan,
  processUploadScan,
  uploadScanFailedListener,
} from "./queues/scan";

import type { EmbeddingProvider } from "./queues/ai-ingestion/embedding";
import type { AiIngestionJobData } from "./queues/ai-ingestion/job";
import type { TenantSemaphore } from "./queues/ai-ingestion/semaphore";
import type { AnthropicClient } from "./queues/exam-generation/anthropic-client";
import type { ExamGenerationJobData } from "./queues/exam-generation/job";
import type { AttendanceAlertJobData } from "./queues/notifications/attendance-alert.worker";
import type { FailedHandler } from "./queues/notifications/dead-letter";
import type {
  DeliverNotificationJobData,
  DispatchNotificationJobData,
} from "./queues/notifications/dispatcher.worker";
import type { PushSender } from "./queues/notifications/push";
import type { UploadScanJobRequest } from "./queues/scan/stuck-scan-sweep";
import type { QueueName } from "@studafy/constants";
import type { Job } from "bullmq";

/** `token` is BullMQ's lock token for the job, needed to move it back to the delayed set. */
export type Processor = (job: Job, token?: string) => Promise<unknown>;

export interface QueueDefinition {
  name: QueueName;
  /** Number of jobs this process runs concurrently for this queue. */
  concurrency: number;
  processor: Processor;
  /**
   * Terminal-failure hook, attached by `createBullmqWorker`. Optional, so the queues with no
   * dead-letter policy are unchanged.
   *
   * Synchronous by type on purpose: BullMQ emits `failed` on every attempt and does not await its
   * listeners, so a handler that returned a promise would be one nobody holds. It may start async
   * work; it owns its own error handling.
   */
  onFailed?: FailedHandler;
}

// The DB-backed processors need a connection string, resolved once at registry construction and
// injected into each queue definition. Read through loadEnv() rather than process.env directly, so
// production's discrete DATABASE_HOST/USER/PASSWORD are honoured — reading DATABASE_URL raw would
// silently fall back to its localhost default in every deployed environment.
const workerEnv = loadEnv();
const databaseUrl = databaseUrlFrom(workerEnv);
const readDatabaseUrl = readDatabaseUrlFrom(workerEnv);

// Every processor runs on the process-wide pools (db/pool.ts) instead of opening a pool per job;
// index.ts closes them on shutdown. Functions, so nothing is built until a job (or a failure
// listener below) asks — the connection strings above stay for the processors that still take
// one: the per-job fallback in their config types, and billing's batch-invoice pool.
const db = () => workerPool(workerEnv);
const readDb = () => workerReadPool(workerEnv);

/**
 * Placeholder processor for a queue that has no domain logic yet. It exists so the worker
 * bootstrap has something real to run end-to-end (see `scripts/smoke-test.ts`); dedicated
 * tickets for each queue replace this with the actual handler.
 */
function placeholderProcessor(name: QueueName): Processor {
  return async (job: Job) => {
    console.log(`[${name}] processed job ${job.id} (${job.name})`);
    return { processed: true };
  };
}

/**
 * The queue the dispatcher fans channel deliveries out onto — the `notifications` queue itself,
 * since that is where the delivery processor lives.
 *
 * Created lazily rather than at module scope, and that matters: registry.test.ts imports this
 * module, and constructing a BullMQ `Queue` opens a Redis connection. A module-scope queue would
 * make a pure unit test require a live Redis. Nothing in that test reaches a branch that dispatches,
 * so the connection is never opened there.
 */
let deliveryQueue: Queue | null = null;

function enqueueDelivery(data: DeliverNotificationJobData): Promise<void> {
  deliveryQueue ??= new Queue(QUEUE_NAMES.NOTIFICATIONS, {
    connection: createRedisConnection(workerEnv) as never,
  });

  // Distributed tracing (ST-260): captures whatever span is active when this runs — the dispatcher
  // job's own CONSUMER span, since createBullmqWorker (worker.ts) made it active around the whole
  // processNotificationDispatch() call this function is called from — so the delivery job continues
  // the same trace the dispatch job did, rather than the dispatch job's parent (the API request).
  return deliveryQueue
    .add(
      JOB_NAMES.DELIVER_NOTIFICATION,
      { ...data, traceContext: injectTraceContext() },
      DELIVERY_JOB_OPTIONS,
    )
    .then(() => undefined);
}

/**
 * The derivations queue, produced by the scan worker on every clean verdict. Lazily created for
 * the same reason `deliveryQueue` is — registry.test.ts imports this module, and constructing a
 * BullMQ `Queue` opens a Redis connection that a pure unit test has no need for.
 */
let derivationQueue: Queue | null = null;

function enqueueDerivation(data: { schoolId: string; materialId: string }): Promise<void> {
  derivationQueue ??= new Queue(QUEUE_NAMES.DERIVATIONS, {
    connection: createRedisConnection(workerEnv) as never,
  });

  return derivationQueue.add(JOB_NAMES.DERIVE_MATERIAL_PREVIEWS, data).then(() => undefined);
}

/**
 * The ai-ingestion producer handle, used by the scan worker to hand a clean AI-visible material to
 * the ingestion queue. Created lazily rather than at module scope for the same reason
 * `deliveryQueue` is: registry.test.ts imports this module, and constructing a BullMQ `Queue`
 * opens a Redis connection.
 */
let aiIngestionQueueInstance: Queue | null = null;

function enqueueIngestion(schoolId: string, materialId: string): Promise<void> {
  aiIngestionQueueInstance ??= new Queue(QUEUE_NAMES.AI_INGESTION, {
    connection: createRedisConnection(workerEnv) as never,
  });
  return enqueueAiIngestion(aiIngestionQueueInstance, schoolId, materialId);
}

/**
 * The maintenance queue's own producer handle: the tenant-closure sweep (ST-268) files a data
 * subject request and then enqueues the job that drains it, back onto this same queue. Lazily
 * created for the same reason `derivationQueue` is.
 */
let maintenanceQueueInstance: Queue | null = null;

let scanQueueInstance: Queue | null = null;

/**
 * The upload-scan sweep's enqueuer (QA-055): the same job and options as the API's. The job id
 * carries the hour, so a file stuck while the scanner is down costs one queued job an hour.
 */
function enqueueUploadScanJobs(requests: readonly UploadScanJobRequest[]): Promise<void> {
  scanQueueInstance ??= new Queue(QUEUE_NAMES.SCAN, {
    connection: createRedisConnection(workerEnv) as never,
  });
  const hour = Math.floor(Date.now() / 3_600_000);
  return scanQueueInstance
    .addBulk(
      requests.map((request) => ({
        name: JOB_NAMES.SCAN_UPLOAD,
        data: request,
        opts: {
          jobId: `sweep-${request.target}-${createHash("sha256").update(request.storageKey).digest("hex").slice(0, 32)}-${hour}`,
          attempts: 3,
          backoff: { type: "exponential", delay: 5_000 },
          removeOnComplete: { age: 7 * 24 * 60 * 60 },
          removeOnFail: { age: 30 * 24 * 60 * 60 },
        },
      })),
    )
    .then(() => undefined);
}

function enqueueDsrJob(input: {
  schoolId: string;
  requestId: string;
  kind: "export" | "erasure";
}): Promise<void> {
  maintenanceQueueInstance ??= new Queue(QUEUE_NAMES.MAINTENANCE, {
    connection: createRedisConnection(workerEnv) as never,
  });
  const jobName =
    input.kind === "export"
      ? JOB_NAMES.RUN_DATA_SUBJECT_EXPORT
      : JOB_NAMES.RUN_DATA_SUBJECT_ERASURE;
  return maintenanceQueueInstance
    .add(
      jobName,
      { requestId: input.requestId, schoolId: input.schoolId },
      {
        jobId: input.requestId,
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: { age: 30 * 24 * 60 * 60 },
        removeOnFail: { age: 30 * 24 * 60 * 60 },
      },
    )
    .then(() => undefined);
}

/**
 * The per-tenant ingestion gate (ST-161): at most `INGESTION_MAX_CONCURRENCY_PER_SCHOOL` ingestion
 * jobs in flight per school across the whole fleet. Built once on first use rather than at module
 * scope — registry.test.ts imports this module, and constructing the semaphore would open a Redis
 * connection (lazyConnect or not, the client object itself is per-connection).
 */
let ingestionSemaphoreInstance: TenantSemaphore | null = null;

function ingestionSemaphore(): TenantSemaphore {
  ingestionSemaphoreInstance ??= createTenantSemaphore({
    redis: createRedisConnection(workerEnv),
    maxConcurrencyPerSchool: workerEnv.INGESTION_MAX_CONCURRENCY_PER_SCHOOL,
  });
  return ingestionSemaphoreInstance;
}

/**
 * The push sender, built once on first use rather than at module scope.
 *
 * Lazy for the same reason `deliveryQueue` is: registry.test.ts imports this module, and in the
 * common case (no FIREBASE_SERVICE_ACCOUNT) construction is harmless, but when one is configured
 * it parses and validates the service account and initialises the Firebase app — work that belongs
 * on the first push job, not in a test import.
 */
let pushSenderInstance: PushSender | null = null;

function pushSender(): PushSender {
  pushSenderInstance ??= createFcmSender(workerEnv, workerLogger);
  return pushSenderInstance;
}

/**
 * The exam-generation queue's Anthropic client (ST-171), built once on first use for the same
 * reason `pushSender()` is: registry.test.ts imports this module and must not pay for constructing
 * a real client (or, when `ANTHROPIC_API_KEY` is unset, must not throw) on import. `null` when
 * unconfigured -- the queue still boots and jobs fail closed at claim time (worker.ts).
 */
let anthropicClientInstance: AnthropicClient | null | undefined;

function examAnthropicClient(): AnthropicClient | null {
  if (anthropicClientInstance === undefined) {
    if (workerEnv.AI_LLM_PROVIDER === "openai-compatible") {
      anthropicClientInstance =
        workerEnv.AI_LLM_API_KEY && workerEnv.AI_LLM_BASE_URL
          ? createAnthropicClient({
              apiKey: workerEnv.AI_LLM_API_KEY,
              apiFormat: "openai-compatible",
              baseUrl: workerEnv.AI_LLM_BASE_URL,
            })
          : null;
    } else {
      anthropicClientInstance = workerEnv.ANTHROPIC_API_KEY
        ? createAnthropicClient({
            apiKey: workerEnv.ANTHROPIC_API_KEY,
            baseUrl: workerEnv.ANTHROPIC_BASE_URL,
          })
        : null;
    }
  }
  return anthropicClientInstance;
}

/**
 * The live embedding provider (ADR-024), shared by ingestion and the chunk re-embed sweep. Built on
 * first use, like the clients above; `null` unless AI_EMBEDDING_MODEL is set on the openai-compatible
 * host, in which case chunks keep the mock vectors the semantic leg never reads.
 */
let embeddingProviderInstance: EmbeddingProvider | null | undefined;

function embeddingProvider(): EmbeddingProvider | null {
  if (embeddingProviderInstance === undefined) {
    embeddingProviderInstance =
      workerEnv.AI_EMBEDDING_MODEL &&
      workerEnv.AI_LLM_PROVIDER === "openai-compatible" &&
      workerEnv.AI_LLM_API_KEY &&
      workerEnv.AI_LLM_BASE_URL
        ? createOpenAiCompatibleEmbeddingProvider({
            apiKey: workerEnv.AI_LLM_API_KEY,
            baseUrl: workerEnv.AI_LLM_BASE_URL,
            model: workerEnv.AI_EMBEDDING_MODEL,
          })
        : null;
  }
  return embeddingProviderInstance;
}

/**
 * One entry per queue in `QUEUE_NAMES` — see `docs/queue-catalog.md` for what each queue is for
 * and why it has the concurrency it does. The workers bootstrap (`src/worker.ts`) starts exactly
 * one BullMQ `Worker` per entry.
 */
export const QUEUE_REGISTRY: QueueDefinition[] = [
  {
    name: QUEUE_NAMES.AI_INGESTION,
    concurrency: 2,
    // Ingests a material: claim the row, extract + chunk its text, store app.material_chunks. The
    // `missing job data` guard keeps the registry unit test (and any stray producer) from opening a
    // database connection for an empty payload.
    processor: async (job: Job, token?: string) => {
      const data = job.data as Partial<AiIngestionJobData>;
      if (!data.materialId || !data.schoolId) {
        return { processed: false, reason: "missing job data" };
      }
      return processIngestJob(
        job,
        {
          databaseUrl,
          sql: db(),
          databaseCaCert: workerEnv.DATABASE_CA_CERT,
          s3Region: workerEnv.S3_REGION,
          s3Endpoint: workerEnv.S3_ENDPOINT,
          bucket: workerEnv.S3_APP_FILES_BUCKET,
          ocrLowConfidenceThreshold: workerEnv.OCR_LOW_CONFIDENCE_THRESHOLD,
          ocrWorkerPath: workerEnv.OCR_WORKER_PATH,
          ocrLangPath: workerEnv.OCR_LANG_PATH,
          semaphore: ingestionSemaphore(),
          enqueueDerivation,
          ...(embeddingProvider() ? { embeddingProvider: embeddingProvider()! } : {}),
        },
        token,
      );
    },
    // The processor itself marks the material failed and alerts the uploader on the last attempt;
    // this only makes that visible in the logs, which otherwise showed nothing for a failed material.
    onFailed: (job, error) => {
      const data = (job?.data ?? {}) as Partial<AiIngestionJobData>;
      const fields = {
        event: "material_ingestion_failed",
        school_id: data.schoolId ?? null,
        material_id: data.materialId ?? null,
        job_id: job?.id ?? null,
        attempts_made: job?.attemptsMade ?? null,
        err: { type: error.name, message: error.message, stack: error.stack },
      };
      if (isTerminalFailure(job)) {
        workerLogger.error(
          fields,
          "material ingestion exhausted its retries; material marked failed",
        );
      } else {
        workerLogger.warn(fields, "material ingestion attempt failed; retrying");
      }
    },
  },
  {
    name: QUEUE_NAMES.AI_EXAM_GENERATION,
    concurrency: 2,
    // Generates one exam session's item bank: load the requested materials' chunks, call the LLM,
    // validate the response, and persist it. The `missing job data` guard mirrors the AI_INGESTION
    // entry above, so registry.test.ts's "every processor returns a defined result for `{data:{}}`"
    // check passes without this queue opening a database connection.
    processor: async (job: Job) => {
      const data = job.data as Partial<ExamGenerationJobData>;
      if (!data.examSessionId || !data.schoolId) {
        return { processed: false, reason: "missing job data" };
      }
      return processExamGeneration(job, {
        databaseUrl,
        sql: db(),
        databaseCaCert: workerEnv.DATABASE_CA_CERT,
        anthropic: examAnthropicClient(),
      });
    },
  },
  {
    name: QUEUE_NAMES.NOTIFICATIONS,
    concurrency: 10,
    // One Worker per queue name, so every notification job type is dispatched from here. A second
    // Worker on this name would compete for the same jobs rather than add a stream.
    //
    // New job types discriminate on job.name, which is what BullMQ gives producers to say what a
    // job is. The bulk-invite branch below still discriminates on payload shape because that is
    // how it was written and its producer names jobs "process-bulk-invite" without relying on it.
    processor: async (job: Job) => {
      if (job.name === JOB_NAMES.EVALUATE_ATTENDANCE_ALERTS) {
        const data = job.data as Partial<AttendanceAlertJobData>;
        if (data.schoolId && data.sessionDate && Array.isArray(data.studentIds)) {
          return processAttendanceAlert(data as AttendanceAlertJobData, db(), job.id ?? null);
        }
        return { processed: false, reason: "missing job data" };
      }

      if (job.name === JOB_NAMES.DISPATCH_NOTIFICATION) {
        const data = job.data as Partial<DispatchNotificationJobData>;
        if (data.schoolId && data.eventId && data.eventType && data.submissionId) {
          return processNotificationDispatch(data as DispatchNotificationJobData, {
            databaseUrl,
            sql: db(),
            enqueueDelivery,
            jobId: job.id ?? null,
          });
        }
        return { processed: false, reason: "missing job data" };
      }

      if (job.name === JOB_NAMES.DELIVER_NOTIFICATION) {
        const data = job.data as Partial<DeliverNotificationJobData>;
        if (data.schoolId && data.dispatchLogId && data.recipientId && data.channel) {
          return processNotificationDelivery(data as DeliverNotificationJobData, {
            databaseUrl,
            sql: db(),
            log: workerLogger,
            push: pushSender(),
          });
        }
        return { processed: false, reason: "missing job data" };
      }

      if (job.name === JOB_NAMES.PUBLISH_DUE_ANNOUNCEMENTS) {
        return publishDueAnnouncements(db(), new Date(), workerLogger);
      }

      // Daily guided-setup reminder emails (000274): writes the outbox events the email
      // dispatcher sends. One system tenant transaction per school.
      if (job.name === JOB_NAMES.RUN_SETUP_REMINDERS) {
        return runSetupReminders(db(), new Date(), workerLogger);
      }

      // The daily digest emails are retired: Studafy sends no notification email. A digest job
      // still queued, or fired by a scheduler not yet removed, is acknowledged and does nothing.
      if (RETIRED_DIGEST_JOB_NAMES.has(job.name)) {
        return skipRetiredDigestJob();
      }

      const data = job.data as { bulkInviteId?: string; schoolId?: string };
      if (data.bulkInviteId && data.schoolId) {
        return processBulkInvite(data as { bulkInviteId: string; schoolId: string }, db());
      }
      // registry.test.ts calls every processor with `{ data: {} }` and requires a defined result,
      // so this fallback is load-bearing rather than defensive.
      return { processed: true };
    },
    // Terminal failures on this queue are dead-lettered to app.notification_dead_letters and raise
    // `notification.dispatchFailed`. Only this queue carries the hook — it is the only one whose
    // jobs a person is waiting on.
    onFailed: deadLetterListener(db(), workerLogger),
  },
  {
    name: QUEUE_NAMES.REPORTS,
    concurrency: 3,
    // The report type registry dispatches every job this queue carries: the scheduled purge sweep
    // (PURGE_EXPIRED_REPORTS) plus each registered report type. Unknown job names resolve without
    // touching the database or S3, which is what keeps the registry unit test (and any stray
    // producer) side-effect-free.
    processor: (job: Job) =>
      processReportJob(job, {
        primaryDatabaseUrl: databaseUrl,
        readDatabaseUrl,
        sql: db(),
        readSql: readDb(),
        s3Region: workerEnv.S3_REGION,
        s3Endpoint: workerEnv.S3_ENDPOINT,
        bucket: workerEnv.S3_APP_FILES_BUCKET,
        databaseCaCert: workerEnv.DATABASE_CA_CERT,
        erpnextBaseUrl: workerEnv.ERPNEXT_API_URL,
        erpnextApiKey: workerEnv.ERPNEXT_API_KEY,
      }),
  },
  {
    name: QUEUE_NAMES.IMPORTS,
    concurrency: 2,
    processor: async (job: Job) => {
      if (job.name === JOB_NAMES.PURGE_ABANDONED_IMPORTS) {
        const sql = db();
        const now = new Date();
        const result = await purgeAbandonedStudentImports(sql, now, workerLogger);
        // Same daily job: original files and leftover cells past the school's retention period.
        const storage =
          workerEnv.S3_REGION && workerEnv.S3_APP_FILES_BUCKET
            ? createReportS3({
                region: workerEnv.S3_REGION,
                endpoint: workerEnv.S3_ENDPOINT,
                bucket: workerEnv.S3_APP_FILES_BUCKET,
              })
            : null;
        const sources = await purgeExpiredImportSources(sql, storage, now, workerLogger);
        // Unmapped columns of imports uploaded before they were recorded, for the platform count.
        const backfill = await backfillUnmappedColumns(sql, workerLogger);
        return {
          processed: true,
          ...result,
          sourceFiles: sources.files,
          sourceCellImports: sources.cellImports,
          sourceFailed: sources.failed,
          unmappedBackfilled: backfill.imports,
          unmappedBackfillFailed: backfill.failed,
        };
      }

      const data = job.data as { importId?: string; schoolId?: string };
      if (!data.importId || !data.schoolId) {
        return { processed: false, reason: "missing job data" };
      }
      return processStudentImport(
        data as { importId: string; schoolId: string },
        db(),
        resolveRecordKeyring(workerEnv),
      );
    },
  },
  {
    name: QUEUE_NAMES.SCAN,
    concurrency: 2,
    // One job per confirmed material (scan-material) or other user upload (scan-upload, F-14).
    // Concurrency 2: each scan holds a clamd connection and streams the object once, and the
    // clean-file availability budget is dominated by scan latency — two in flight keeps that low
    // without oversubscribing the scanner app's clamd pool.
    processor: (job: Job) => {
      const storage = {
        databaseUrl,
        sql: db(),
        databaseCaCert: workerEnv.DATABASE_CA_CERT,
        s3: workerEnv.S3_REGION
          ? createScanS3({ region: workerEnv.S3_REGION, endpoint: workerEnv.S3_ENDPOINT })
          : null,
        bucket: workerEnv.S3_APP_FILES_BUCKET,
        clamd: {
          host: workerEnv.CLAMAV_HOST ?? "",
          port: workerEnv.CLAMAV_PORT,
          timeoutMs: workerEnv.CLAMAV_TIMEOUT_MS,
          maxFileBytes: workerEnv.CLAMAV_MAX_FILE_BYTES,
          // The scanner starts on demand on fly.io; wait out its cold start before streaming.
          startupWaitMs: CLAMD_STARTUP_WAIT_MS,
        },
      };
      if (isUploadScanJob(job)) {
        return processUploadScan(job, { ...storage, log: workerLogger });
      }
      return processMaterialScan(job, { ...storage, enqueueDerivation, enqueueIngestion });
    },
    // Terminal failures fail closed: the material or upload is marked failed (never served) and
    // the failure is logged; a material's uploader is also alerted. See scan-material.worker.ts and
    // scan-upload.worker.ts.
    onFailed: (() => {
      const onMaterialFailed = materialScanFailedListener(db(), workerLogger);
      const onUploadFailed = uploadScanFailedListener(db(), workerLogger);
      return (job, error) =>
        isUploadScanJob(job) ? onUploadFailed(job, error) : onMaterialFailed(job, error);
    })(),
  },
  {
    name: QUEUE_NAMES.DERIVATIONS,
    concurrency: 2,
    // One job per clean material, enqueued by the scan worker. Rasterizes the object into a
    // thumbnail (and first-page preview for PDFs) without ever modifying the original; unsupported
    // or unreadable content degrades to a NULL-key skip, never a failed material. Concurrency 2
    // mirrors the scan queue: each job holds the whole source in memory while rasterizing, so two
    // in flight keeps peak memory modest without making thumbnails trail availability.
    // The same queue carries the on-demand render of one cited PDF page (render-material-page,
    // enqueued by the API's page-image route), which shares this pool's memory bound.
    processor: (job: Job) => {
      const config = {
        databaseUrl,
        sql: db(),
        databaseCaCert: workerEnv.DATABASE_CA_CERT,
        s3: workerEnv.S3_REGION
          ? createDerivationS3({ region: workerEnv.S3_REGION, endpoint: workerEnv.S3_ENDPOINT })
          : null,
        bucket: workerEnv.S3_APP_FILES_BUCKET,
      };
      return job.name === JOB_NAMES.RENDER_MATERIAL_PAGE
        ? processMaterialPageRender(job, config)
        : processMaterialDerivation(job, config);
    },
  },
  {
    name: QUEUE_NAMES.BILLING,
    concurrency: 1,
    processor: async (job) =>
      processBillingJob(
        job,
        databaseUrl,
        {
          s3Region: workerEnv.S3_REGION,
          s3Endpoint: workerEnv.S3_ENDPOINT,
          bucket: workerEnv.S3_APP_FILES_BUCKET,
        },
        db(),
        // Opens the schools' sealed e-invoicing credentials (000301).
        resolveRecordKeyring(workerEnv),
      ),
    // Terminal failures of `process-billing-event` park the app.billing_events row itself (ST-132).
    // The row already holds the verbatim provider payload, the reason and the attempt count, so it
    // is the dead-letter record — a separate table would be a second copy of data this one has in
    // full. ERPNext invoice jobs share this queue and are ignored by the listener.
    onFailed: billingDeadLetterListener(db(), workerLogger),
  },
  {
    name: QUEUE_NAMES.OUTBOX_RELAY,
    concurrency: 5,
    processor: placeholderProcessor(QUEUE_NAMES.OUTBOX_RELAY),
  },
  {
    name: QUEUE_NAMES.MAINTENANCE,
    // 1: an erasure walks every discovered tenant table inside one transaction (tenant-erasure.
    // worker.ts) -- concurrent runs buy nothing but lock contention on the same rows.
    concurrency: 1,
    processor: (job: Job) =>
      processMaintenanceJob(
        job,
        {
          primaryDatabaseUrl: databaseUrl,
          databaseCaCert: workerEnv.DATABASE_CA_CERT,
          sql: db(),
          s3Region: workerEnv.S3_REGION,
          s3Endpoint: workerEnv.S3_ENDPOINT,
          bucket: workerEnv.S3_APP_FILES_BUCKET,
          stripeSecretKey: workerEnv.STRIPE_SECRET_KEY,
          googlePlayPackageName: workerEnv.GOOGLE_PLAY_PACKAGE_NAME,
          googlePlayServiceAccount: workerEnv.GOOGLE_PLAY_SERVICE_ACCOUNT,
          recordKeyring: resolveRecordKeyring(workerEnv),
          enqueueUploadScans: enqueueUploadScanJobs,
          ...(embeddingProvider() ? { embeddingProvider: embeddingProvider()! } : {}),
        },
        enqueueDsrJob,
      ),
  },
  {
    name: QUEUE_NAMES.PROVISIONING,
    concurrency: 2,
    processor: placeholderProcessor(QUEUE_NAMES.PROVISIONING),
  },
];
