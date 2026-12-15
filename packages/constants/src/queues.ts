/**
 * BullMQ queue names. The single source of truth for queue identifiers — producers (API routes,
 * other workers) and the workers app's queue registry must import these rather than hardcoding
 * strings, so a typo or rename can't silently split one queue into two.
 */
export const QUEUE_NAMES = {
  AI_INGESTION: "ai-ingestion",
  NOTIFICATIONS: "notifications",
  REPORTS: "reports",
  IMPORTS: "imports",
  BILLING: "billing",
  OUTBOX_RELAY: "outbox-relay",
  PROVISIONING: "provisioning",
  // Malware scanning of uploaded objects (ClamAV). Consumes one job per confirmed material
  // (scan-material) and one per other user upload (scan-upload); the verdict decides whether the
  // file becomes downloadable or is quarantined.
  SCAN: "file-scan",
  // Material thumbnail/preview derivation. Consumes one job per clean material, enqueued by the
  // file-scan worker after it flips the material to `ready`. Derived images are cosmetic — their
  // failures never affect material availability, so this queue must stay independent of the scan
  // verdict the moment it is made.
  DERIVATIONS: "derivations",
  // Exam-mode item-bank generation (ST-171). Consumes one job per app.exam_sessions row: loads the
  // requested materials' chunks, asks the LLM for a mixed mcq/short-answer item set grounded on
  // them, validates it the same three-layer way quiz generation does, and persists the result. Split
  // from ai-ingestion because this queue calls the LLM plane (a different failure mode and latency
  // budget than parse/OCR/embed) rather than only transforming already-ingested text.
  AI_EXAM_GENERATION: "ai-exam-generation",
  // GDPR export/erasure pipeline (ST-268). Carries the tenant-closure sweep and every data subject
  // request (export or erasure, tenant- or user-scoped) apps/workers/src/queues/maintenance drains
  // from app.data_subject_requests. Separate from `reports`: a DSR outcome is a structured bundle or
  // an in-place redaction, not one rendered artifact, and its retry/failure posture (never silently
  // drop a legal obligation) does not belong mixed in with report generation's.
  MAINTENANCE: "maintenance",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

/**
 * Parking lots for jobs that exhausted their retries. Deliberately NOT in QUEUE_NAMES.
 *
 * QUEUE_NAMES is the set of queues apps/workers runs a BullMQ `Worker` for, and
 * `QueueDefinition.name` is typed `QueueName` — so keeping dead-letter names in a separate constant
 * with a separate type makes "attach a worker to a dead-letter queue" a compile error rather than a
 * review comment. That is stricter than the runtime bijection registry.test.ts already enforces,
 * and it keeps that bijection meaning what it says: a queue in QUEUE_NAMES has a real processor.
 *
 * The durable dead-letter record is app.notification_dead_letters (000074), not a Redis list. A
 * queue with no worker never completes a job, so `removeOnComplete` never fires and it grows without
 * bound; BullMQ's own failed set already retains the job data, `failedReason` and per-attempt
 * stacks for the 30-day `removeOnFail` window, and already supports `job.retry()`. This constant
 * reserves the name for the operator replay tool that drains it.
 */
export const DEAD_LETTER_QUEUE_NAMES = {
  NOTIFICATIONS: "notifications-dlq",
} as const;

export type DeadLetterQueueName =
  (typeof DEAD_LETTER_QUEUE_NAMES)[keyof typeof DEAD_LETTER_QUEUE_NAMES];

/**
 * BullMQ job names, for queues that carry more than one kind of work.
 *
 * A queue name says which worker picks the job up; a job name says what it is. The `notifications`
 * queue carries several unrelated jobs, and its processor dispatches on these — so producer and
 * consumer live in different apps and must agree on the string. Same reasoning as QUEUE_NAMES:
 * a typo here would silently route a job to the fallback branch instead of failing.
 */
export const JOB_NAMES = {
  EVALUATE_ATTENDANCE_ALERTS: "evaluate-attendance-alerts",
  GENERATE_ATTENDANCE_EXPORT: "generate-attendance-export",
  GENERATE_FINANCE_REPORT: "generate-finance-report",
  // Async CSV export of a school's audit log (ST-046x). Carries the durable job identity
  // (auditExportJobDataSchema); the resolved filter rides in app.audit_export_jobs.parameters,
  // which the store reads at claim time.
  GENERATE_AUDIT_EXPORT: "generate-audit-export",
  // Per-student term progress report (ST-176). One job per (student, term); the payload carries the
  // student/term ids and the report renders published grades, attendance and teacher comments.
  GENERATE_PROGRESS_REPORT: "generate-progress-report",
  GENERATE_INVOICE: "generate-invoice",
  GENERATE_BATCH_INVOICES: "generate-batch-invoices",
  // Opening balances (000288): one job per confirmed import, turning each of its pending rows into a
  // submitted ERPNext opening Sales Invoice. Carries the import's id; the rows ride in
  // app.opening_balance_import_rows, so a retry resumes with the rows still pending.
  GENERATE_OPENING_BALANCE_INVOICES: "generate-opening-balance-invoices",
  // Retired: the daily digest emails (parent attendance/fee digest, and the per-recipient
  // notification digest). Studafy sends no notification email. The names stay so the workers can
  // remove their schedulers from Redis and drop any job still queued under them
  // (apps/workers/src/queues/notifications/email/retired-digests.ts).
  SEND_DIGESTS: "send-digests",
  SEND_NOTIFICATION_DIGESTS: "send-notification-digests",
  // Notification dispatch (ST-139). DISPATCH resolves recipients and decides what each of them
  // should receive; DELIVER carries one already-decided message to one recipient on one channel.
  // They are separate jobs because the fan-out is transactional and idempotent while the delivery
  // is an external call — retrying the second must not re-run the first.
  DISPATCH_NOTIFICATION: "dispatch-notification",
  DELIVER_NOTIFICATION: "deliver-notification",
  // Stripe webhook retry (ST-132). Carries only a provider event id: the verified payload is already
  // durable in app.billing_events, and a job that carried a copy could disagree with it. Signature
  // verification is not repeated on retry — it happened once, at intake, over the raw bytes, which
  // is the only moment it can be done at all.
  PROCESS_BILLING_EVENT: "process-billing-event",
  // Grace-period dunning (ST-134). Scheduled job: drives the dunning email sequence, suspends
  // subscriptions whose grace window has elapsed, and stamps nothing itself — the deadline is set
  // by the state machine when a subscription enters `grace_period`. Carries no payload.
  RUN_DUNNING: "run-dunning",
  // Tap subscription renewals (ST-298). Scheduled job: charges the saved card of each Tap-billed
  // subscription whose period has ended, retries declines, and ends or hands to grace the ones
  // that cannot renew. Carries no payload. Tap has no subscriptions of its own, so this is the
  // Tap counterpart of Stripe Billing's automatic renewal.
  RUN_TAP_RENEWALS: "run-tap-renewals",
  // Nightly seat reconciliation (ST-136). Scheduled job: reconciles each active subscription's
  // enrolled-student count against the billed Stripe seat quantity — prorated upgrade on drift up,
  // next-cycle downgrade on drift down, and a drift report to the school's ORG_ADMINs. Carries no
  // payload: the sweep reads every school's seats and Stripe state straight from the database.
  RUN_SEAT_RECONCILIATION: "run-seat-reconciliation",
  // Daily storage-quota reconciliation (ST-16x). Scheduled job: recomputes each school's
  // app.storage_usage_meters row from the bucket inventory, converging the drift (quarantine
  // deletions, lifecycle expirations, orphaned objects) that event-driven increments cannot see.
  // Carries no payload: the sweep reads every school's usage and the S3 bucket directly.
  RUN_STORAGE_QUOTA_RECONCILIATION: "run-storage-quota-reconciliation",
  // Every 10 minutes: cancel and refund duplicate storage subscriptions (000219) the webhook
  // pipeline retired when a school bought storage a second time. Carries no payload.
  RUN_STORAGE_DUPLICATE_RESOLVER: "run-storage-duplicate-resolver",
  // Daily finance reconciliation. Scheduled job: asks apps/api to reconcile every school's
  // installment_cache against ERPNext (POST /api/finance/reconciliation/run, X-Api-Key) -- the API owns
  // the per-school ERPNext clients, so the worker only triggers it. Carries no payload.
  RUN_FINANCE_RECONCILIATION: "run-finance-reconciliation",
  // Daily late fees (000300). Scheduled job: for every school with late fees on, raises a separate
  // ERPNext invoice for each overdue invoice or instalment past its grace days, once per item and
  // period (the idempotency key), so running it twice never charges twice. Carries no payload.
  RUN_LATE_FEES: "run-late-fees",
  // Government e-invoicing (000301). Scheduled every 5 minutes: queues the invoices and credit notes
  // of schools with e-invoicing on, then builds, checks and submits those due (new ones, and
  // retries with backoff). Carries no payload.
  RUN_EINVOICE_SUBMISSIONS: "run-einvoice-submissions",
  // School license lifecycle (session 3 of docs/billing/feature-licensing.md). Scheduled hourly:
  // expires licenses past their end date, expires quotes past their valid-until date, and marks
  // invoices overdue. Never suspends: suspension is the super admin's decision. Carries no payload.
  RUN_LICENSE_LIFECYCLE: "run-license-lifecycle",
  // License billing reminders, after the lifecycle run: licenses ending in 30 and 7 days, invoices
  // due and overdue, receipts uploaded. In-app notifications, each sent once. Carries no payload.
  RUN_LICENSE_REMINDERS: "run-license-reminders",
  // The 1st of each month (UTC): opens the month's feature usage meters, at zero, for every seat
  // holder of an active license. Carries no payload.
  RUN_USAGE_PERIOD_START: "run-usage-period-start",
  // Student AI opt-in notices (000235). Scheduled hourly: tells parents "Student AI is available for
  // <child>" once per child and open window, and once a day tells the school's admins and principals
  // about new opt-ins. In-app and push only. Carries no payload.
  RUN_AI_OPTIN_NOTICES: "run-ai-optin-notices",
  // Student AI monthly statements (000251, 000272). Scheduled on the 1st of each month at 06:00 UTC:
  // states the month that just ended for every school (collected opt-in months less the school's share, and its licence
  // shares that became final) and tells the super admins they wait for approval. Carries no payload.
  RUN_AI_REVENUE_SHARE_STATEMENTS: "run-ai-revenue-share-statements",
  // Malware scan of a confirmed material. Carries the material id, its permanent storage
  // key, and the user to notify if the verdict is not clean. One job per confirm, at most once:
  // the worker claims the material by its 'scanning' status and flips it to a terminal state.
  SCAN_MATERIAL: "scan-material",
  // Malware scan of every other user upload other people can download (F-14): submission and
  // assignment files, question pictures, message images, record documents, expense and license
  // receipts, school application proofs, student import files. Carries the upload target (one of
  // UPLOAD_SCAN_TARGETS), the school (null for a school application), and the object's permanent
  // key. Same file-scan queue and worker pool as SCAN_MATERIAL; the worker claims the row by its
  // scan status and the key, so a duplicate or stale job (the file was since replaced) is a no-op.
  SCAN_UPLOAD: "scan-upload",
  // Thumbnail + first-page preview derivation of a clean material. Carried by the derivations
  // queue; enqueued by the file-scan worker right after a clean verdict. Carries only the material
  // id: the worker reads storage_key/mime_type from the row, so a retry never acts on stale payload
  // data. A duplicate job is a no-op (the worker only derives while thumbnail_key is NULL).
  DERIVE_MATERIAL_PREVIEWS: "derive-material-previews",
  // One PDF page of a material rendered to a JPEG, for the page an Ask AI answer cites. Carried by
  // the derivations queue; enqueued by the API (GET .../materials/{materialId}/pages/{page}/image)
  // the first time a student asks for a page that is not rendered yet. Carries the school,
  // material and page; the worker reads storage_key/mime_type from the row. Its job id is
  // materialPageRenderJobId (material-page-images.ts), so concurrent asks for one page queue one
  // render, and a re-render is a harmless overwrite of the same key.
  RENDER_MATERIAL_PAGE: "render-material-page",
  // Scheduled purge of report artifacts whose 7-day window has elapsed. Carries no payload: the
  // sweep reads completed report rows older than the retention window from both report job tables
  // and deletes their stored objects. Registered on the reports queue via Job Scheduler.
  PURGE_EXPIRED_REPORTS: "purge-expired-reports",
  // Scheduled purge of abandoned student-CSV imports (ST-190 follow-up). Carries no payload: the
  // sweep reads app.student_imports rows still in 'uploaded'/'validated' status (i.e. never
  // confirmed) whose retention window has elapsed and deletes them, per school. Registered on the
  // imports queue via Job Scheduler.
  PURGE_ABANDONED_IMPORTS: "purge-abandoned-imports",
  // Ingestion of a confirmed, clean-scanned material (ST-161). Carries only the school and
  // material ids (aiIngestionJobDataSchema); the worker claims the material by its 'queued'
  // status and drives it parse -> (ocr) -> chunk -> embed -> ready. Enqueued by the scan worker
  // on a clean verdict and by the API on re-ingest / re-enable, with attempts + exponential
  // backoff so a saturated per-tenant concurrency slot retries instead of failing the job.
  INGEST_MATERIAL: "ingest-material",
  // Exam-mode item-bank generation (ST-171). Carries the resolved model/tier plus the generation
  // scope (materialIds, questionCount, questionTypes); the worker claims the app.exam_sessions row
  // by its `generating` status, so a retried job re-attempts the same generation rather than
  // creating a duplicate session.
  GENERATE_EXAM: "generate-exam",
  // Scheduled publish sweep for announcements (ST-194). Carries no payload: the sweep reads
  // app.announcements rows still `scheduled` whose scheduled_at is due, per school, and publishes
  // each via @studafy/announcements' publishAnnouncement — the same function the API calls
  // synchronously for an immediate send. Registered on the notifications queue via Job Scheduler,
  // since it is a notifications-shaped concern, not a report or import one.
  PUBLISH_DUE_ANNOUNCEMENTS: "publish-due-announcements",
  // Daily guided-setup reminder emails (000274). Carries no payload: per school, works out each
  // school admin's, principal's and finance person's setup progress and, on a slowing schedule
  // (apps/workers/src/queues/notifications/setup-reminder-pace.ts), writes one
  // `setupGuide.reminderEmail` outbox event to whoever is due. Registered on the notifications
  // queue via Job Scheduler.
  RUN_SETUP_REMINDERS: "run-setup-reminders",
  // Scheduled tenant-closure sweep (ST-268). Carries no payload: reads every school whose
  // subscription has reached 'closed' (packages/billing's state machine) and, per school, files the
  // one export request the closure needs and -- once it has completed and the retention hold has
  // elapsed -- the one erasure request that follows it. Idempotent by construction: it only ever
  // files a row that does not already exist (app.data_subject_requests). Registered on the
  // maintenance queue via Job Scheduler.
  RUN_TENANT_CLOSURE_SWEEP: "run-tenant-closure-sweep",
  // Scheduled account-deletion sweep (000143). Carries no payload: per school, runs every
  // self-service deletion whose 14-day grace period has ended -- stops AI billing, detaches the
  // account from the school, files and enqueues its erasure. Idempotent: a run account is archived
  // and drops out of the due set. Registered on the maintenance queue via Job Scheduler.
  RUN_ACCOUNT_DELETION_SWEEP: "run-account-deletion-sweep",
  // One data subject request, export half (ST-268). Carries only the request id and school id --
  // the request's scope (tenant/user), subject and reason are read from app.data_subject_requests at
  // claim time, the same "queue carries identity, the row carries the rest" split
  // GENERATE_AUDIT_EXPORT already uses.
  RUN_DATA_SUBJECT_EXPORT: "run-data-subject-export",
  // One data subject request, erasure half (ST-268). Same payload shape as the export job above;
  // dispatched to a different processor because an erasure has no artifact to render and upload.
  RUN_DATA_SUBJECT_ERASURE: "run-data-subject-erasure",
  // Scheduled purge of Ask AI messages past their 90-day `expires_at` (ST-309). Carries no payload:
  // the sweep runs app.delete_expired_ai_messages() per school until a batch comes back short.
  // Registered on the maintenance queue via Job Scheduler.
  PURGE_EXPIRED_AI_MESSAGES: "purge-expired-ai-messages",
  // Scheduled re-embed of material chunks whose vectors are not from the live embedding model
  // (ADR-024): the pre-ADR-024 mock vectors, outage fallbacks, or an older model. Carries no payload.
  // Registered on the maintenance queue via Job Scheduler; a no-op without AI_EMBEDDING_MODEL.
  REEMBED_STALE_CHUNKS: "reembed-stale-chunks",
  // Scheduled creation of the coming months' partitions of the monthly-partitioned tables
  // (app.audit_logs, app.attendance_sessions, app.attendance_records). Neither family has a default
  // partition, so a write dated in a month with no partition fails; this keeps three months ready.
  // Carries no payload. Registered on the maintenance queue via Job Scheduler.
  ENSURE_TABLE_PARTITIONS: "ensure-table-partitions",
  // Scheduled deletion of sensitive student and parent record answers past their retention period
  // (docs/modules/student-records.md "Retention"): a field's months, default 12, counted from when
  // the student left (app.students.left_at) or, for a parent, from when their last child left.
  // Carries no payload. Registered on the maintenance queue via Job Scheduler.
  PURGE_EXPIRED_SENSITIVE_RECORDS: "purge-expired-sensitive-records",
  // Scheduled removal of IP addresses older than 90 days (docs/modules/account-deletion.md "IP
  // addresses"): sets app.refresh_tokens.ip_address (per school) and app.security_events.client_ip
  // (global) to NULL in batches. app.audit_logs is append-only and keeps its addresses. Carries no
  // payload. Registered on the maintenance queue via Job Scheduler.
  PURGE_EXPIRED_IP_ADDRESSES: "purge-expired-ip-addresses",
  // Every 15 minutes (QA-055): re-enqueue uploads stuck in `scanning`, and scan the ones left
  // `unscanned` from before scanning covered them. Maintenance queue.
  SWEEP_STUCK_UPLOAD_SCANS: "sweep-stuck-upload-scans",
  // Scheduled deletion of materials that will never become available: an upload never confirmed
  // after 24 hours, and a failed material left for 14 days. Their stored files are removed and the
  // space released. Carries no payload. Registered on the maintenance queue via Job Scheduler
  // (apps/workers/src/queues/maintenance/abandoned-material-sweep.ts).
  PURGE_ABANDONED_MATERIALS: "purge-abandoned-materials",
  // Scheduled deletion of data past its fixed retention period (docs/modules/data-retention.md):
  // security events, sales inquiries, rejected school applications (and their proof file) and
  // in-app notifications after 12 months, data subject request export bundles 30 days after the
  // request finished. Carries no payload: the periods are DATA_RETENTION_RULES in
  // data-retention-sweep.ts. Registered on the maintenance queue via Job Scheduler.
  PURGE_EXPIRED_RETAINED_DATA: "purge-expired-retained-data",
  // Cost & budget reporting sweep (ST-293). Carries `{ mode: "daily" | "monthly" }`: "daily"
  // logs month-to-date AI spend and Stripe fees; "monthly" logs the previous month's full
  // structured cost report (AI margin, Stripe fees, budget verdict). Both reach Axiom as log lines.
  // No other payload: both modes read every school's AI usage straight from the database.
  // Registered on the billing queue via Job Scheduler.
  RUN_COST_REPORT: "run-cost-report",
} as const;

export type JobName = (typeof JOB_NAMES)[keyof typeof JOB_NAMES];

/**
 * BullMQ job options for one material ingestion (ST-161). Shared by both producers — the file-scan
 * worker after a clean verdict and the API's AI re-enable route — so retry policy and retention
 * can't drift between them. `attempts` includes the first run: 5 tries with exponential backoff,
 * because parse/OCR/embed are long-running but transiently contended — an embedding 429 or a
 * saturated per-tenant concurrency slot should retry, not fail the file. Flattened as a plain
 * object rather than a `JobsOptions`-typed constant because @studafy/constants has no BullMQ
 * dependency; BullMQ accepts the shape structurally.
 */
export const INGESTION_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: { age: 7 * 24 * 60 * 60 },
  removeOnFail: { age: 30 * 24 * 60 * 60 },
} as const;

/**
 * BullMQ job options for one exam item-bank generation (ST-171). 3 attempts, not ingestion's 5: a
 * single LLM call is either transiently unavailable (worth a couple of retries) or its output fails
 * grounding validation (retrying rarely helps, same posture quiz generation's doc documents for its
 * own synchronous path) — there is no multi-stage pipeline here to make more retries pay for
 * themselves. Mirrors the finance report queue's `attempts: 3` for the same reason.
 */
export const EXAM_GENERATION_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: { age: 7 * 24 * 60 * 60 },
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const;
