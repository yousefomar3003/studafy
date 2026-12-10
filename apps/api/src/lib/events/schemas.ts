import { DOMAIN_EVENTS, SUBSCRIPTION_STATUSES, type DomainEvent } from "@studafy/constants";
import { z } from "zod";

const uid = z.string().uuid();

/**
 * Per-event payload schemas. Single source of truth: the `EventPayloadMap` type is derived from
 * these via `z.infer`, so callers get compile-time payload checking without a separate type
 * definition.
 */
export const eventPayloadSchemas = {
  // ── User ──────────────────────────────────────────────────────────────
  [DOMAIN_EVENTS.USER_CREATED]: z.object({ userId: uid }),
  [DOMAIN_EVENTS.USER_SUSPENDED]: z.object({ userId: uid }),
  [DOMAIN_EVENTS.USER_INVITED]: z.object({ userId: uid }),

  // ── Account ──────────────────────────────────────────────────────────
  [DOMAIN_EVENTS.ACCOUNT_DELETION_REQUESTED]: z.object({
    // Not .email(), for the reason ACCOUNT_DELETED gives below — and here a stored address failing
    // the check would also turn the enumeration-safe 202 into a 500 for addresses that exist.
    email: z.string().min(1),
    expiresAt: z.string().datetime(),
    // Every school the confirmed request will delete an account in, so the email says exactly
    // what the link does.
    schoolNames: z.array(z.string().min(1)).min(1),
    // The one-time confirmation token, for the same reason INVITATION_SENT carries its token: the
    // email is sent asynchronously from this row.
    token: z.string().min(1),
  }),
  [DOMAIN_EVENTS.ACCOUNT_DELETED]: z.object({
    userId: uid,
    // Not .email(): this is emitted inside the deletion transaction, and a stored address that
    // fails Zod's format check must not be able to block a deletion. Resend rejects it instead.
    email: z.string().min(1),
    completesBy: z.string().datetime(),
  }),

  // ── School ───────────────────────────────────────────────────────────
  [DOMAIN_EVENTS.SCHOOL_REGISTERED]: z.object({
    schoolId: uid,
    adminUserId: uid,
    email: z.string().email(),
    slug: z.string(),
  }),
  [DOMAIN_EVENTS.SCHOOL_VERIFICATION_EMAIL_SENT]: z.object({
    schoolId: uid,
    email: z.string().email(),
    expiresAt: z.string().datetime(),
    // The one-time verification token, so the email dispatcher can build the verify link. The raw
    // token normally exists only in the API response; the outbox is the one other place the same
    // bearer credential must travel, because the email is sent asynchronously from this event.
    token: z.string().min(1),
  }),
  [DOMAIN_EVENTS.SCHOOL_EMAIL_VERIFIED]: z.object({
    schoolId: uid,
    email: z.string().email(),
    slug: z.string(),
  }),
  [DOMAIN_EVENTS.SCHOOL_CREATED]: z.object({
    schoolId: uid,
    slug: z.string(),
    name: z.string(),
    countryId: uid,
    defaultCurrencyId: uid,
  }),

  // ── Invitation ────────────────────────────────────────────────────────
  [DOMAIN_EVENTS.INVITATION_SENT]: z.object({
    invitationId: uid,
    email: z.string().email(),
    role: z.string(),
    expiresAt: z.string().datetime(),
    invitedByUserId: uid.nullable(),
    // The one-time invitation token, so the email dispatcher can build the accept link. The raw
    // token normally exists only in the API response; the outbox is the one other place the same
    // bearer credential must travel, because the email is sent asynchronously from this event.
    token: z.string().min(1),
  }),
  [DOMAIN_EVENTS.INVITATION_REVOKED]: z.object({
    invitationId: uid,
    email: z.string().email(),
    role: z.string(),
  }),

  // ── Organization ──────────────────────────────────────────────────────
  [DOMAIN_EVENTS.ORGANIZATION_CREATED]: z.object({ organizationId: uid }),
  [DOMAIN_EVENTS.ORGANIZATION_UPDATED]: z.object({ organizationId: uid }),

  // ── Course ────────────────────────────────────────────────────────────
  [DOMAIN_EVENTS.COURSE_CREATED]: z.object({ courseId: uid }),
  [DOMAIN_EVENTS.COURSE_PUBLISHED]: z.object({ courseId: uid }),
  [DOMAIN_EVENTS.COURSE_ARCHIVED]: z.object({ courseId: uid }),

  // ── Enrollment ────────────────────────────────────────────────────────
  [DOMAIN_EVENTS.ENROLLMENT_CREATED]: z.object({
    enrollmentId: uid,
    courseId: uid,
    studentId: uid,
  }),
  [DOMAIN_EVENTS.ENROLLMENT_APPROVED]: z.object({
    enrollmentId: uid,
    courseId: uid,
    studentId: uid,
  }),
  [DOMAIN_EVENTS.ENROLLMENT_CANCELLED]: z.object({
    enrollmentId: uid,
    courseId: uid,
    studentId: uid,
  }),

  // ── Assignment ────────────────────────────────────────────────────────
  [DOMAIN_EVENTS.ASSIGNMENT_PUBLISHED]: z.object({
    assignmentId: uid,
    courseId: uid,
  }),
  [DOMAIN_EVENTS.ASSIGNMENT_DEADLINE_EXTENDED]: z.object({
    assignmentId: uid,
    courseId: uid,
  }),

  // ── Attendance ────────────────────────────────────────────────────────
  // A class register carries classId; a section's daily register (000280) carries sectionId.
  [DOMAIN_EVENTS.ATTENDANCE_SESSION_SUBMITTED]: z.union([
    z.object({ sessionId: uid, classId: uid }),
    z.object({ sessionId: uid, sectionId: uid }),
  ]),

  // ── Submission ────────────────────────────────────────────────────────
  [DOMAIN_EVENTS.SUBMISSION_CREATED]: z.object({
    submissionId: uid,
    assignmentId: uid,
    studentId: uid,
  }),
  [DOMAIN_EVENTS.SUBMISSION_GRADED]: z.object({
    submissionId: uid,
    assignmentId: uid,
    studentId: uid,
  }),
  [DOMAIN_EVENTS.SUBMISSION_RESUBMISSION_REQUESTED]: z.object({
    submissionId: uid,
    assignmentId: uid,
    studentId: uid,
  }),

  // ── Discussion ────────────────────────────────────────────────────────
  [DOMAIN_EVENTS.DISCUSSION_POSTED]: z.object({ discussionId: uid }),
  [DOMAIN_EVENTS.DISCUSSION_MODERATED]: z.object({ discussionId: uid }),

  // ── Materials ─────────────────────────────────────────────────────────
  [DOMAIN_EVENTS.MATERIAL_UPLOADED]: z.object({
    materialId: uid,
    classId: uid,
  }),
  [DOMAIN_EVENTS.MATERIAL_AI_ENABLED]: z.object({ materialId: uid }),
  [DOMAIN_EVENTS.MATERIAL_AI_DISABLED]: z.object({ materialId: uid }),
  // The worker's quarantine transaction. schoolId is on the outbox row already but is repeated so
  // consumers can ignore the row and trust the payload. `virus` is the ClamAV signature name.
  [DOMAIN_EVENTS.MATERIAL_QUARANTINED]: z.object({
    materialId: uid,
    schoolId: uid,
    virus: z.string(),
  }),
  // Written by trg_materials_published (000228), not by emit(): the database raises it the first
  // time a material turns `ready`, whichever service or worker made the change.
  [DOMAIN_EVENTS.MATERIAL_PUBLISHED]: z.object({
    materialId: uid,
    classId: uid,
  }),

  // ── Study Group ───────────────────────────────────────────────────────
  [DOMAIN_EVENTS.STUDY_GROUP_CREATED]: z.object({ groupId: uid }),
  [DOMAIN_EVENTS.STUDY_GROUP_JOINED]: z.object({ groupId: uid }),

  // ── Certificate ───────────────────────────────────────────────────────
  // A mark sheet (assessmentId null) or a single assessment approved for one section (000229).
  [DOMAIN_EVENTS.MARKS_RELEASED]: z.object({
    sectionId: uid,
    subjectId: uid,
    termId: uid.nullable(),
    assessmentId: uid.nullable(),
  }),
  [DOMAIN_EVENTS.CERTIFICATE_ISSUED]: z.object({
    certificateId: uid,
    studentId: uid,
  }),
  [DOMAIN_EVENTS.CERTIFICATE_REVOKED]: z.object({
    certificateId: uid,
    studentId: uid,
  }),

  // ── Attendance ────────────────────────────────────────────────────────
  // One event per breach, not per notified parent: consumers care that the threshold was crossed,
  // and the recipient list is a property of that fact rather than a separate occurrence.
  [DOMAIN_EVENTS.ATTENDANCE_ALERT_RAISED]: z.object({
    studentId: uid,
    ruleType: z.enum(["consecutive_days", "period_count"]),
    thresholdValue: z.number().int().positive(),
    absentDays: z.number().int().positive(),
    boundaryDate: z.string().date(),
    parentUserIds: z.array(uid),
  }),

  // ── Digest ────────────────────────────────────────────────────────────
  // One event per parent per digest run, produced by the workers digest producer from the
  // parent-facing outbox events that accumulated since the previous run. It carries everything
  // the email dispatcher needs to render, so the producer owns the aggregation and the channel
  // stays a dumb renderer.
  [DOMAIN_EVENTS.DIGEST_SENT]: z.object({
    parentUserId: uid,
    email: z.string().email(),
    digestDate: z.string().date(),
    items: z
      .array(
        z.object({
          kind: z.enum(["attendance_alert", "fee_overdue"]),
          studentName: z.string().nullable(),
          text: z.string().min(1),
          occurredAt: z.string().datetime(),
        }),
      )
      .min(1),
  }),

  // One event per recipient per run, produced by the workers notification-digest producer from
  // whichever app.notifications rows that recipient has opted to receive by email as a digest
  // (notification_type is one of DIGEST_ELIGIBLE_NOTIFICATION_TYPES minus ATTENDANCE_ALERT, which
  // keeps its own DIGEST_SENT pipeline above). title/body are carried verbatim from the
  // already-rendered notification row, so this producer stays a pure aggregator rather than a
  // second place notification copy is written.
  [DOMAIN_EVENTS.NOTIFICATION_DIGEST_SENT]: z.object({
    userId: uid,
    email: z.string().email(),
    digestDate: z.string().date(),
    items: z
      .array(
        z.object({
          notificationType: z.string().min(1),
          title: z.string().min(1),
          body: z.string().min(1),
          occurredAt: z.string().datetime(),
        }),
      )
      .min(1),
  }),

  // ── Timetable ───────────────────────────────────────────────────────
  [DOMAIN_EVENTS.TIMETABLE_APPROVED]: z.object({
    timetableVersionId: uid,
    termId: uid,
    approvedByUserId: uid,
    slotCount: z.number().int(),
  }),
  [DOMAIN_EVENTS.TIMETABLE_REJECTED]: z.object({
    timetableVersionId: uid,
    termId: uid,
    rejectedReason: z.string(),
  }),

  // ── Exam ───────────────────────────────────────────────────────────
  [DOMAIN_EVENTS.EXAM_SCHEDULED]: z.object({
    examId: uid,
    classId: uid,
    scheduledByUserId: uid,
  }),
  [DOMAIN_EVENTS.EXAM_UPDATED]: z.object({
    examId: uid,
    classId: uid,
    updatedByUserId: uid,
  }),
  [DOMAIN_EVENTS.EXAM_CANCELLED]: z.object({
    examId: uid,
    classId: uid,
  }),

  // ── Grade workflow ────────────────────────────────────────────────
  [DOMAIN_EVENTS.GRADES_SUBMITTED]: z.object({
    submissionId: uid,
    gradebookId: uid,
    studentId: uid,
  }),
  [DOMAIN_EVENTS.GRADES_PUBLISHED]: z.object({
    submissionId: uid,
    gradebookId: uid,
    studentId: uid,
    approvedByUserId: uid,
    // QA-031: who the realtime gateway tells (the student's account, linked guardians). Optional
    // so events already in the outbox still parse; they then reach no one.
    recipientUserIds: z.array(uid).optional(),
  }),

  // ── Finance reconciliation (ST-122) ────────────────────────────────
  [DOMAIN_EVENTS.FEE_INSTALLMENT_OVERDUE]: z.object({
    studentId: uid,
    scheduleId: uid,
    dueDate: z.string().date(),
    outstandingAmountMinor: z.number().int(),
  }),
  [DOMAIN_EVENTS.FINANCE_RECONCILIATION_DIVERGENCE]: z.object({
    schoolId: uid,
    studentId: uid,
    erpnextFeeScheduleId: z.string(),
    erpnextOutstanding: z.number(),
    localOutstanding: z.number(),
  }),

  // ── Notification dispatch (ST-139) ────────────────────────────────
  // Correlation handles only. The error message and stack live in app.notification_dead_letters,
  // which is tenant-isolated; this payload is published verbatim onto the Redis pub/sub channel
  // `events:{school_id}:{event_name}` with no redaction, and outbox rows are never reaped — so a
  // dispatch stack (recipient addresses, provider request ids) must not travel in it. A consumer
  // that needs detail follows deadLetterId into the table.
  [DOMAIN_EVENTS.NOTIFICATION_DISPATCH_FAILED]: z.object({
    deadLetterId: uid,
    jobId: z.string(),
    jobName: z.string(),
    queueName: z.string(),
    attemptsMade: z.number().int().positive(),
    errorClass: z.string().max(200),
    failedAt: z.string(),
  }),

  // ── Inbox read state (ST-142) ────────────────────────────────────────
  // Raised by the inbox API inside the transaction that applies read_at. userId is the recipient
  // whose devices/badge a consumer must update; unreadCount is the fresh value, computed in the
  // emitting transaction, so a badge consumer broadcasts it without a database round-trip. Both
  // events ride the pub/sub channel `events:{school_id}:{event_name}`, so schoolId needs no place
  // in the payload.
  [DOMAIN_EVENTS.NOTIFICATION_READ]: z.object({
    userId: uid,
    notificationId: uid,
    unreadCount: z.number().int().nonnegative(),
  }),
  [DOMAIN_EVENTS.NOTIFICATION_ALL_READ]: z.object({
    userId: uid,
    unreadCount: z.number().int().nonnegative(),
  }),

  // ── Subscription state transitions (ST-133) ───────────────────────
  // Emitted by the billing state machine inside the transaction that applies the status change.
  //
  // Correlation handles and enum values only — no plan names, no amounts, no customer identifiers.
  // Like NOTIFICATION_DISPATCH_FAILED above, these are published verbatim onto the Redis pub/sub
  // channel `events:{school_id}:{event_name}` with no redaction, and outbox rows are never reaped.
  //
  // entitlementsVersion is the value the emitting transaction's version bump returned. It is what
  // makes invalidation version-guarded rather than a blind DEL: a consumer that arrives out of order
  // can refuse to move the cached version backwards, and the JWT middleware sees the new version the
  // moment the cache is written rather than waiting for someone to re-resolve from Postgres. The
  // `>= 2` floor mirrors ck_entitlement_versions_version — an absent row is version 1, so the first
  // persisted bump is 2 and no event can ever carry the genesis value.
  [DOMAIN_EVENTS.SUBSCRIPTION_STATUS_CHANGED]: z.object({
    schoolId: uid,
    subscriptionId: uid,
    previousStatus: z.enum(SUBSCRIPTION_STATUSES),
    status: z.enum(SUBSCRIPTION_STATUSES),
    entitlementsVersion: z.number().int().min(2),
  }),
  [DOMAIN_EVENTS.AI_SUBSCRIPTION_STATUS_CHANGED]: z.object({
    schoolId: uid,
    studentId: uid,
    aiSubscriptionId: uid,
    previousStatus: z.enum(SUBSCRIPTION_STATUSES),
    status: z.enum(SUBSCRIPTION_STATUSES),
    entitlementsVersion: z.number().int().min(2),
  }),
  // A person's feature grants changed (docs/billing/feature-licensing.md). Carries no status: the
  // grants are many rows from several sources, and the consumer only needs the user and the version
  // to floor `ent:usr:{userId}`.
  [DOMAIN_EVENTS.USER_ENTITLEMENT_CHANGED]: z.object({
    schoolId: uid,
    userId: uid,
    entitlementsVersion: z.number().int().min(2),
  }),

  // ── Grace-period dunning (ST-134) ──────────────────────────────────
  // Raised by the billing dunning sweep once per school subscription per stage of the reminder
  // sequence, for each ORG_ADMIN the reminder is addressed to. The payload mirrors what
  // apps/workers/src/queues/billing/dunning-sweep.ts writes raw -- same convention as
  // SUBSCRIPTION_STATUS_CHANGED above: a divergence here surfaces as a dropped invalidation, never
  // as a crash. schoolId/subscriptionId are correlation handles for pub/sub subscribers; the email
  // dispatcher renders from the rest.
  [DOMAIN_EVENTS.SUBSCRIPTION_DUNNING_SENT]: z.object({
    schoolId: uid,
    subscriptionId: uid,
    email: z.string().email(),
    planName: z.string().min(1),
    dueDate: z.string().datetime(),
    gracePeriodEndsAt: z.string().datetime(),
  }),

  // ── Seat reconciliation (ST-136) ───────────────────────────────────
  // Raised by the billing seat-reconciliation sweep once per school subscription with drift
  // (enrolled count ≠ billed seat quantity), for each ORG_ADMIN the drift report is addressed to.
  // The payload mirrors what apps/workers/src/queues/billing/seat-reconciliation.ts writes raw.
  // proratedAmountMinor/currency are set on upgrades only (Stripe's invoice-preview amount, billed
  // immediately); effectivePeriodEnd is set on downgrades only (next renewal, when the lower seat
  // count starts billing).
  // ── AI subscription pause/resume (school suspension) ──────────────
  // Raised by pauseAiSubscriptionsForSchoolSuspension / resumeAiSubscriptionsForSchoolReactivation
  // (apps/api/src/modules/subscriptions/services/school-suspension-service.ts), once per affected
  // student, in the same transaction as the AI subscription's status change. schoolId/
  // aiSubscriptionId are correlation handles; the email dispatcher renders from `email` alone.
  [DOMAIN_EVENTS.AI_SUBSCRIPTION_PAUSED]: z.object({
    schoolId: uid,
    aiSubscriptionId: uid,
    studentId: uid,
    email: z.string().email(),
  }),
  [DOMAIN_EVENTS.AI_SUBSCRIPTION_RESUMED]: z.object({
    schoolId: uid,
    aiSubscriptionId: uid,
    studentId: uid,
    email: z.string().email(),
  }),

  // ── AI add-on bought in the app: purchase and withdrawal-waiver confirmation ──
  // Raised by registerStorePurchase (apps/api/src/modules/subscriptions/store/service.ts) once per
  // store purchase whose waiver it records, for a student with an email address. The email is the
  // durable-medium confirmation EU consumer law asks for (Terms of Service 7.7). acknowledgedAt is
  // when the student ticked the box, recordedAt when the server recorded the purchase with it.
  // ── Licence instalment billing emails (000233) ────────────────────
  // Raised by the workers' licence reminder job (apps/workers/src/queues/billing/license-reminders.ts
  // writes it raw), once per instalment and kind for each billing recipient. Everything the email
  // shows rides in the payload, so the dispatcher renders it without reading the invoice again.
  [DOMAIN_EVENTS.LICENSE_PAYMENT_EMAIL]: z.object({
    schoolId: uid,
    invoiceId: uid,
    instalmentId: uid,
    kind: z.enum(["instalment_overdue", "ai_stop_warning", "ai_stopped"]),
    email: z.string().email(),
    locale: z.enum(["en", "ar"]),
    invoiceNumber: z.string().min(1),
    instalmentPosition: z.number().int().positive(),
    instalmentCount: z.number().int().positive(),
    amount: z.string().min(1),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    stopDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    licenseStartsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    licenseEndsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    paymentReference: z.string().min(1),
    paymentLink: z.string().url().nullable(),
    bankDetails: z
      .object({
        bankName: z.string(),
        accountName: z.string(),
        iban: z.string(),
        swift: z.string(),
        currencyCode: z.string(),
      })
      .nullable(),
  }),

  // ── Guided setup ─────────────────────────────────────────────────────
  // Raised by the workers' setup reminder job, once per reminder email (000274). The counts are the
  // person's checklists together (@studafy/setup-guide `totals`): doneCount counts skipped steps as
  // finished. nextStepId is the first step still to do (a SETUP_STEPS id), null when none is left.
  [DOMAIN_EVENTS.SETUP_REMINDER_EMAIL]: z.object({
    schoolId: uid,
    userId: uid,
    email: z.string().email(),
    locale: z.enum(["en", "ar"]),
    doneCount: z.number().int().nonnegative(),
    totalCount: z.number().int().positive(),
    nextStepId: z.string().min(1).nullable(),
    unsubscribeToken: z.string().regex(/^[0-9a-f]{64}$/),
  }),

  // ── Licence change requests (000278) ───────────────────────────────
  // Raised by createChangeRequest (apps/api/src/modules/licensing/service.ts) in the transaction
  // that inserts the request. The notify consumer tells the super admins in-app; the email
  // dispatcher emails the onboarding inbox, rendering from the payload alone (the school's name it
  // reads itself). Seat counts are the totals asked for, null meaning "no change"; tiers are the
  // display names of the tiers asked for.
  [DOMAIN_EVENTS.LICENSE_CHANGE_REQUEST_CREATED]: z.object({
    schoolId: uid,
    requestId: uid,
    requestedByUserId: uid,
    note: z.string().min(1),
    studentSeats: z.number().int().nonnegative().nullable(),
    teacherSeats: z.number().int().nonnegative().nullable(),
    parentSeats: z.number().int().nonnegative().nullable(),
    includeFamilyPlus: z.boolean().nullable(),
    studentTier: z.string().min(1).nullable(),
    teacherTier: z.string().min(1).nullable(),
    parentTier: z.string().min(1).nullable(),
    months: z.number().int().positive().nullable(),
    startsOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
    paymentPlan: z.enum(["monthly", "yearly", "custom"]).nullable(),
  }),

  [DOMAIN_EVENTS.AI_STORE_PURCHASE_CONFIRMED]: z.object({
    schoolId: uid,
    aiSubscriptionId: uid,
    studentId: uid,
    email: z.string().email(),
    platform: z.enum(["apple", "google"]),
    acknowledgedAt: z.string().datetime(),
    recordedAt: z.string().datetime(),
    termsVersion: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),

  [DOMAIN_EVENTS.SUBSCRIPTION_SEAT_DRIFT_REPORTED]: z.object({
    schoolId: uid,
    subscriptionId: uid,
    email: z.string().email(),
    planName: z.string().min(1),
    activeSeatCount: z.number().int().nonnegative(),
    billedSeatCount: z.number().int().nonnegative(),
    delta: z.number().int(),
    direction: z.enum(["upgrade", "downgrade"]),
    proratedAmountMinor: z.number().int().nonnegative().nullable(),
    currency: z.string().min(1).nullable(),
    effectivePeriodEnd: z.string().datetime().nullable(),
  }),

  // ── ERPNext (freeform — external system payloads) ─────────────────────
  [DOMAIN_EVENTS.ERPNEXT_INVOICE_SUBMITTED]: z.record(z.string(), z.unknown()),
  [DOMAIN_EVENTS.ERPNEXT_FEE_DUE]: z.record(z.string(), z.unknown()),
  [DOMAIN_EVENTS.ERPNEXT_PAYMENT_RECEIVED]: z.record(z.string(), z.unknown()),
  [DOMAIN_EVENTS.ERPNEXT_CREDIT_NOTE_ISSUED]: z.record(z.string(), z.unknown()),
  [DOMAIN_EVENTS.ERPNEXT_FEE_STRUCTURE_SUBMITTED]: z.record(z.string(), z.unknown()),
} as const;

/**
 * Compile-time payload type for each domain event. Derived from the Zod schemas so there's
 * exactly one source of truth.
 */
export type EventPayloadMap = {
  [K in DomainEvent]: z.infer<(typeof eventPayloadSchemas)[K]>;
};
